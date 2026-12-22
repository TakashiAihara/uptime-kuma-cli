import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { beat, type FakeKuma, startFakeKuma } from "./helpers/fake-kuma";
import { creds, run, type Sandbox, sandbox } from "./helpers/run";

let kuma: FakeKuma;
let sb: Sandbox;

const http = (id: number, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  type: "http",
  active: true,
  url: `https://${name}.example.com`,
  hostname: null,
  port: null,
  interval: 60,
  retryInterval: 60,
  timeout: 48,
  proxyId: null,
  docker_host: null,
  dns_resolve_server: "1.1.1.1",
  parent: null,
  maxretries: 0,
  notificationIDList: {},
  accepted_statuscodes: ["200-299"],
  ...extra,
});

const group = (id: number, name: string) => ({
  id,
  name,
  type: "group",
  active: true,
  parent: null,
  notificationIDList: {},
});

beforeEach(async () => {
  sb = sandbox();
  kuma = await startFakeKuma({
    monitors: [
      http(7, "Taba", { notificationIDList: { "3": true, "5": true } }),
      http(2, "dav", { notificationIDList: [4] }),
      { ...http(9, "trade1 push"), type: "push", url: null, active: false },
    ],
    // the notification rows the fixture monitors link to; none is a default
    notifications: [3, 4, 5].map((id) => ({
      id,
      name: `n${id}`,
      active: true,
      isDefault: false,
      userId: 1,
      config: "{}",
    })),
  });
});
afterEach(async () => {
  await kuma.close();
  sb.cleanup();
});

const addCalls = () => kuma.calls.filter((c) => c.event === "add");

const defaultProxy = () => ({
  id: 3,
  user_id: 1,
  protocol: "http",
  host: "p",
  port: 1,
  auth: 0,
  username: null,
  password: null,
  active: 1,
  default: 1,
  created_date: "",
});

describe("monitors list", () => {
  test("prints every monitor sorted by id with normalized notification ids", async () => {
    const r = await run(sb, ["monitors", "list"], creds(kuma.url));
    expect(r.code).toBe(0);
    const out = r.json();
    expect(out.map((m: any) => m.id)).toEqual([2, 7, 9]);
    expect(out[0]).toEqual({
      id: 2,
      name: "dav",
      type: "http",
      active: true,
      url: "https://dav.example.com",
      hostname: null,
      port: null,
      interval: 60,
      parent: null,
      notificationIDList: [4],
      tags: [],
    });
    expect(out[1].notificationIDList).toEqual([3, 5]);
  });

  test("hides the password in a URL with credentials and keeps plain URLs as they are", async () => {
    kuma.state.monitors.find((m) => m.id === 7)!.url =
      "https://u1:fixture-hidden-u1@x.example.com/p";
    const r = await run(sb, ["monitors", "list"], creds(kuma.url));
    expect(r.code).toBe(0);
    expect(r.stdout).not.toContain("fixture-hidden-u1");
    const out = r.json();
    expect(out.find((m: any) => m.id === 7).url).toBe("https://***@x.example.com/p");
    expect(out.find((m: any) => m.id === 2).url).toBe("https://dav.example.com");
  });

  test("hides a schemeless credential and a lone userinfo token entirely", async () => {
    kuma.state.monitors.find((m) => m.id === 7)!.url = "u1:fixture-hidden-u3@x.example.com:2375";
    kuma.state.monitors.find((m) => m.id === 2)!.url = "https://fixture-hidden-t1@x.example.com/";
    const r = await run(sb, ["monitors", "list"], creds(kuma.url));
    expect(r.code).toBe(0);
    expect(r.stdout).not.toContain("fixture-hidden-u3");
    expect(r.stdout).not.toContain("fixture-hidden-t1");
    const out = r.json();
    expect(out.find((m: any) => m.id === 7).url).toBe("***");
    expect(out.find((m: any) => m.id === 2).url).toBe("https://***@x.example.com/");
  });

  test("--name filters case-insensitively by substring", async () => {
    const r = await run(sb, ["monitors", "list", "--name", "TAB"], creds(kuma.url));
    expect(r.code).toBe(0);
    expect(r.json().map((m: any) => m.id)).toEqual([7]);
  });

  test("works when the maintenance and status page lists never arrive", async () => {
    kuma.state.skipLists = ["maintenanceList", "statusPageList"];
    const r = await run(sb, ["monitors", "list"], creds(kuma.url));
    expect(r.code).toBe(0);
    expect(r.json().map((m: any) => m.id)).toEqual([2, 7, 9]);
  });
});

describe("monitors get", () => {
  test("prints the whole monitor", async () => {
    const r = await run(sb, ["monitors", "get", "7"], creds(kuma.url));
    expect(r.code).toBe(0);
    const m = r.json();
    expect(m.maxretries).toBe(0);
    expect(m.accepted_statuscodes).toEqual(["200-299"]);
    expect(m.notificationIDList).toEqual([3, 5]);
  });

  test("redacts secret fields but keeps empty ones and the push token", async () => {
    Object.assign(
      kuma.state.monitors.find((m) => m.id === 9)!,
      {
        pushToken: "visible-push-tok",
        basic_auth_pass: "fixture-hidden-1",
        oauth_client_secret: "fixture-hidden-2",
        tlsKey: "fixture-hidden-3",
        headers: '{"X-Auth":"fixture-hidden-4"}',
        body: '{"k":"fixture-hidden-5"}',
        mqttPassword: "fixture-hidden-6",
        radiusPassword: "fixture-hidden-7",
        radiusSecret: "fixture-hidden-8",
        databaseConnectionString: "postgres://u:fixture-hidden-9@db/x",
        basic_auth_user: "visible-user",
        tlsCert: "",
      },
    );
    const r = await run(sb, ["monitors", "get", "9"], creds(kuma.url));
    expect(r.code).toBe(0);
    for (let i = 1; i <= 9; i++) expect(r.stdout).not.toContain(`fixture-hidden-${i}`);
    const m = r.json();
    expect(m.basic_auth_pass).toBe("***");
    expect(m.databaseConnectionString).toBe("***");
    expect(m.pushToken).toBe("visible-push-tok");
    expect(m.basic_auth_user).toBe("visible-user");
    expect(m.tlsCert).toBe("");
  });

  test("redacts grpc fields and the secret parts of kafkaProducerSaslOptions", async () => {
    Object.assign(
      kuma.state.monitors.find((m) => m.id === 9)!,
      {
        grpcBody: '{"k":"fixture-hidden-g1"}',
        grpcMetadata: '{"m":"fixture-hidden-g2"}',
        kafkaProducerSaslOptions: {
          mechanism: "aws",
          username: "kuser",
          accessKeyId: "AKIDVISIBLE",
          awsRegion: "ap-northeast-1",
          secretAccessKey: "fixture-hidden-g3",
          sessionToken: "fixture-hidden-g4",
        },
      },
    );
    const r = await run(sb, ["monitors", "get", "9"], creds(kuma.url));
    expect(r.code).toBe(0);
    for (let i = 1; i <= 4; i++) expect(r.stdout).not.toContain(`fixture-hidden-g${i}`);
    const m = r.json();
    expect(m.grpcBody).toBe("***");
    expect(m.grpcMetadata).toBe("***");
    expect(m.kafkaProducerSaslOptions).toEqual({
      mechanism: "aws",
      username: "kuser",
      accessKeyId: "AKIDVISIBLE",
      awsRegion: "ap-northeast-1",
      secretAccessKey: "***",
      sessionToken: "***",
    });
  });

  test("get hides the password in the URL too", async () => {
    kuma.state.monitors.find((m) => m.id === 7)!.url =
      "https://u1:fixture-hidden-u2@x.example.com/";
    const r = await run(sb, ["monitors", "get", "7"], creds(kuma.url));
    expect(r.code).toBe(0);
    expect(r.stdout).not.toContain("fixture-hidden-u2");
    expect(r.json().url).toBe("https://***@x.example.com/");
  });

  test("an empty secret field stays empty so the reader can tell it is unset", async () => {
    Object.assign(
      kuma.state.monitors.find((m) => m.id === 9)!,
      { basic_auth_pass: "", tlsKey: null },
    );
    const r = await run(sb, ["monitors", "get", "9"], creds(kuma.url));
    expect(r.code).toBe(0);
    expect(r.json().basic_auth_pass).toBe("");
    expect(r.json().tlsKey).toBeNull();
  });

  test("redacts databaseConnectionString and the mysql radiusPassword", async () => {
    kuma.state.monitors.push({
      ...http(50, "mydb"),
      type: "mysql",
      url: null,
      databaseConnectionString: "mysql://u:fixture-hidden-db@db/x",
      radiusPassword: "fixture-hidden-mysql-pw",
    });
    const r = await run(sb, ["monitors", "get", "50"], creds(kuma.url));
    expect(r.code).toBe(0);
    expect(r.stdout).not.toContain("fixture-hidden-db");
    expect(r.stdout).not.toContain("fixture-hidden-mysql-pw");
    const m = r.json();
    expect(m.type).toBe("mysql");
    expect(m.databaseConnectionString).toBe("***");
    expect(m.radiusPassword).toBe("***");
  });

  // Kuma 2.x fields that 1.23 never sends; the fake stores whatever the
  // fixture sets, like a 2.x monitorList would carry them
  test.each([
    "bearer_token",
    "gamedigToken",
    "rabbitmqPassword",
    "sshPassword",
    "sshPrivateKey",
    "sshPassphrase",
  ])("get prints %s as *** when non-empty and keeps an empty one", async (key) => {
    const secret = ["fixture", key].join("-");
    const target = kuma.state.monitors.find((m) => m.id === 9)!;
    Object.assign(target, { [key]: secret });
    const r = await run(sb, ["monitors", "get", "9"], creds(kuma.url));
    expect(r.code).toBe(0);
    expect(r.json()[key]).toBe("***");
    expect(r.stdout).not.toContain(secret);

    Object.assign(target, { [key]: "" });
    const empty = await run(sb, ["monitors", "get", "9"], creds(kuma.url));
    expect(empty.code).toBe(0);
    expect(empty.json()[key]).toBe("");
  });

  test("an unknown id exits 1", async () => {
    const r = await run(sb, ["monitors", "get", "404"], creds(kuma.url));
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("404");
  });
});

describe("monitors add", () => {
  test("http: sends the UI defaults and prints the new monitor", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "new-site",
        "--url",
        "https://new.example.com",
        "--interval",
        "120",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect(r.json()).toEqual({
      id: 10,
      name: "new-site",
      type: "http",
      active: true,
      notificationIDList: [],
    });
    const [call] = addCalls();
    const sent = call!.args[0] as Record<string, any>;
    expect(sent.url).toBe("https://new.example.com");
    expect(sent.interval).toBe(120);
    expect(sent.method).toBe("GET");
    expect(sent.maxredirects).toBe(10);
    expect(sent.accepted_statuscodes).toEqual(["200-299"]);
    expect(sent.kafkaProducerBrokers).toEqual([]);
    expect(sent.kafkaProducerSaslOptions).toEqual({ mechanism: "None" });
    expect(sent.notificationIDList).toEqual({});
  });

  test("keyword: sends the keyword", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "keyword",
        "--name",
        "kw",
        "--url",
        "https://kw.example.com",
        "--keyword",
        "Welcome",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.type).toBe("keyword");
    expect(sent.keyword).toBe("Welcome");
  });

  test("json-query: sends jsonPath and expectedValue", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "json-query",
        "--name",
        "relay",
        "--url",
        "https://api.example.com/relays",
        "--json-path",
        '$[hostname="jp-1"].active',
        "--expected-value",
        "true",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.jsonPath).toBe('$[hostname="jp-1"].active');
    expect(sent.expectedValue).toBe("true");
  });

  test("port: sends hostname and numeric port", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "port",
        "--name",
        "ssh",
        "--hostname",
        "10.0.0.5",
        "--port",
        "2222",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.hostname).toBe("10.0.0.5");
    expect(sent.port).toBe(2222);
  });

  test("push: puts a 32-char token in add itself and prints the push URL", async () => {
    const r = await run(
      sb,
      ["monitors", "add", "--type", "push", "--name", "cron-a"],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const out = r.json();
    expect(out.pushToken).toMatch(/^[A-Za-z0-9]{32}$/);
    expect(out.pushUrl).toBe(`${kuma.url}/api/push/${out.pushToken}?status=up&msg=OK&ping=`);
    expect((addCalls()[0]!.args[0] as any).pushToken).toBe(out.pushToken);
    expect(kuma.calls.filter((c) => c.event === "editMonitor")).toHaveLength(0);
  });

  test("push: --push-token is used as given", async () => {
    const r = await run(
      sb,
      ["monitors", "add", "--type", "push", "--name", "cron-b", "--push-token", "given-token-123"],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect(r.json().pushToken).toBe("given-token-123");
  });

  test("--paused sends active false", async () => {
    const r = await run(
      sb,
      ["monitors", "add", "--type", "push", "--name", "later", "--paused"],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect(r.json().active).toBe(false);
    expect((addCalls()[0]!.args[0] as any).active).toBe(false);
  });

  test("--notifications-from copies an object-shaped list and --notification-id adds to it", async () => {
    kuma.state.notifications.push({
      id: 8,
      name: "n8",
      active: true,
      isDefault: false,
      userId: 1,
      config: "{}",
    });
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "push",
        "--name",
        "n1",
        "--notifications-from",
        "7",
        "--notification-id",
        "8",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).notificationIDList).toEqual({
      "3": true,
      "5": true,
      "8": true,
    });
  });

  test("--notifications-from copies a list-shaped notificationIDList as an object", async () => {
    const r = await run(
      sb,
      ["monitors", "add", "--type", "push", "--name", "n2", "--notifications-from", "2"],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).notificationIDList).toEqual({ "4": true });
  });

  test("--notifications-from keeps the default notifications on top of the copied list", async () => {
    // unlike the UI's Clone, which sends the source list alone: `add` follows
    // the UI's Add flow, where defaults attach to every new monitor
    kuma.state.notifications.push({
      id: 6,
      name: "def",
      active: true,
      isDefault: true,
      userId: 1,
      config: "{}",
    });
    const r = await run(
      sb,
      ["monitors", "add", "--type", "push", "--name", "n3", "--notifications-from", "7"],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).notificationIDList).toEqual({
      "3": true,
      "5": true,
      "6": true,
    });
    expect(r.json().notificationIDList).toEqual([3, 5, 6]);
  });

  test("--notifications-from warns with the id and name of each copied notification only", async () => {
    const source = kuma.state.monitors.find((m) => m.id === 7)!;
    source.name = 'the "src"\nmonitor';
    source.notificationIDList = [5, 3];
    kuma.state.notifications.find((n) => n.id === 5)!.name = 'ops "main"\nalerts';
    kuma.state.notifications.push(
      { id: 6, name: "def", active: true, isDefault: true, userId: 1, config: "{}" },
      { id: 8, name: "own", active: true, isDefault: false, userId: 1, config: "{}" },
    );
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "push",
        "--name",
        "nw1",
        "--notifications-from",
        "7",
        "--notification-id",
        "8",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect(r.stderr).toBe(
      'warning: notifications copied from monitor 7 ("the \\"src\\"\\nmonitor"): 3 ("n3"), 5 ("ops \\"main\\"\\nalerts")\n',
    );
    expect(r.json().notificationIDList).toEqual([3, 5, 6, 8]);
  });

  test("--notifications-from also names a copied notification that is a default or named itself", async () => {
    kuma.state.notifications.find((n) => n.id === 3)!.isDefault = true;
    const file = join(sb.dir, "monitor.json");
    writeFileSync(file, JSON.stringify({ upsideDown: false }));
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "push",
        "--name",
        "nw6",
        "--notifications-from",
        "7",
        "--notification-id",
        "5",
        "--set",
        "description=x",
        "--config-file",
        file,
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect(r.stderr).toBe(
      'warning: notifications copied from monitor 7 ("Taba"): 3 ("n3"), 5 ("n5")\n',
    );
    expect(r.json().notificationIDList).toEqual([3, 5]);
  });

  test("--notifications-from does not warn when the source has no notifications", async () => {
    const r = await run(
      sb,
      ["monitors", "add", "--type", "push", "--name", "nw2", "--notifications-from", "9"],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect(r.json().notificationIDList).toEqual([]);
    expect(r.stderr).toBe("");
  });

  test.each(["--set", "--config-file"])(
    "--notifications-from does not warn when %s replaces the copied list",
    async (source) => {
      const file = join(sb.dir, "monitor.json");
      writeFileSync(file, JSON.stringify({ notificationIDList: [3] }));
      const value = source === "--set" ? "notificationIDList=[3]" : file;
      const r = await run(
        sb,
        [
          "monitors",
          "add",
          "--type",
          "push",
          "--name",
          "nw3",
          "--notifications-from",
          "7",
          source,
          value,
        ],
        creds(kuma.url),
      );
      expect(r.code).toBe(0);
      expect(r.json().notificationIDList).toEqual([3]);
      expect(r.stderr).toBe("");
    },
  );

  test("--notifications-from does not warn when Kuma refuses the add", async () => {
    kuma.state.fail = { add: "add refused" };
    const r = await run(
      sb,
      ["monitors", "add", "--type", "push", "--name", "nw4", "--notifications-from", "7"],
      creds(kuma.url),
    );
    expect(r.code).toBe(1);
    expect(r.stderr).toBe("add refused\n");
  });

  test("--notifications-from still warns when a tag fails after the monitor was created", async () => {
    kuma.state.tags = [{ id: 5, name: "env", color: "#fff" }];
    kuma.state.fail = { addMonitorTag: "tag refused" };
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "push",
        "--name",
        "nw5",
        "--notifications-from",
        "Taba",
        "--tag",
        "5",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(1);
    expect(r.stderr).toContain(
      'warning: notifications copied from monitor 7 ("Taba"): 3 ("n3"), 5 ("n5")\n',
    );
    expect(r.stderr).toContain("was created, but attaching tag 5 failed: tag refused");
  });

  test("--no-default-notifications sends only the named notification ids", async () => {
    kuma.state.notifications = [
      { id: 6, name: "def", active: true, isDefault: true, userId: 1, config: "{}" },
      { id: 8, name: "other", active: true, isDefault: false, userId: 1, config: "{}" },
    ];
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "push",
        "--name",
        "nd1",
        "--notification-id",
        "8",
        "--no-default-notifications",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.notificationIDList).toEqual({ "8": true });
    expect(r.json().notificationIDList).toEqual([8]);
  });

  test("--no-default-notifications alone sends an empty notificationIDList", async () => {
    kuma.state.notifications = [
      { id: 6, name: "def", active: true, isDefault: true, userId: 1, config: "{}" },
    ];
    const r = await run(
      sb,
      ["monitors", "add", "--type", "push", "--name", "nd0", "--no-default-notifications"],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.notificationIDList).toEqual({});
    expect(r.json().notificationIDList).toEqual([]);
  });

  test("--no-default-notifications keeps the --notifications-from list without defaults", async () => {
    kuma.state.notifications.push({
      id: 6,
      name: "def",
      active: true,
      isDefault: true,
      userId: 1,
      config: "{}",
    });
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "push",
        "--name",
        "ndf",
        "--notifications-from",
        "7",
        "--no-default-notifications",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.notificationIDList).toEqual({ "3": true, "5": true });
    expect(r.json().notificationIDList).toEqual([3, 5]);
  });

  test("a hatch notificationIDList still wins over --no-default-notifications", async () => {
    kuma.state.notifications = [
      { id: 6, name: "def", active: true, isDefault: true, userId: 1, config: "{}" },
      { id: 8, name: "other", active: true, isDefault: false, userId: 1, config: "{}" },
    ];
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "push",
        "--name",
        "ndh",
        "--no-default-notifications",
        "--set",
        "notificationIDList=[8]",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.notificationIDList).toEqual({ "8": true });
    expect(r.json().notificationIDList).toEqual([8]);
  });

  test.each([[["--notification-id", "99"]], [["--set", "notificationIDList=[99]"]]])(
    "a notification id missing from notificationList exits 1: %p",
    async (extra) => {
      const r = await run(
        sb,
        ["monitors", "add", "--type", "push", "--name", "nn", ...extra],
        creds(kuma.url),
      );
      expect(r.code).toBe(1);
      expect(r.stderr).toContain("notification 99 not found");
      expect(addCalls()).toHaveLength(0);
    },
  );

  test("--notifications-from fails on ids a deleted notification left behind", async () => {
    kuma.state.monitors.push({
      ...http(20, "stale"),
      notificationIDList: { "77": true },
    });
    const r = await run(
      sb,
      ["monitors", "add", "--type", "push", "--name", "nn", "--notifications-from", "20"],
      creds(kuma.url),
    );
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("notification 77 not found");
    expect(addCalls()).toHaveLength(0);
  });

  test("--proxy-id, --max-retries, --retry-interval, --resend-interval and --timeout are sent as numbers", async () => {
    kuma.state.proxies = [{ ...defaultProxy(), id: 4, default: 0 }];
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "px",
        "--url",
        "https://px.example.com",
        "--proxy-id",
        "4",
        "--max-retries",
        "3",
        "--retry-interval",
        "30",
        "--resend-interval",
        "5",
        "--timeout",
        "20",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.proxyId).toBe(4);
    expect(sent.maxretries).toBe(3);
    expect(sent.retryInterval).toBe(30);
    expect(sent.resendInterval).toBe(5);
    expect(sent.timeout).toBe(20);
  });

  test("an exact same name exits 3 without sending add", async () => {
    const r = await run(
      sb,
      ["monitors", "add", "--type", "push", "--name", "Taba"],
      creds(kuma.url),
    );
    expect(r.code).toBe(3);
    expect(r.json()).toEqual({ id: 7, name: "Taba", skipped: true });
    expect(addCalls()).toHaveLength(0);
  });

  test("a name that only differs in case is added", async () => {
    const r = await run(
      sb,
      ["monitors", "add", "--type", "push", "--name", "taba"],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect(addCalls()).toHaveLength(1);
  });

  test.each([
    [["--type", "http", "--name", "x"], "--url"],
    [["--type", "keyword", "--name", "x", "--url", "https://x"], "--keyword"],
    [
      ["--type", "json-query", "--name", "x", "--url", "https://x", "--json-path", "$.a"],
      "--expected-value",
    ],
    [["--type", "port", "--name", "x", "--hostname", "h"], "--port"],
    [["--type", "dns", "--name", "x"], "--type"],
  ])("missing or bad options exit 2 before connecting: %p", async (args, word) => {
    const r = await run(sb, ["monitors", "add", ...args], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain(word);
    expect(kuma.calls).toHaveLength(0);
  });

  test.each([
    [["--type", "push", "--name", "x", "--keyword", "k"], "--keyword"],
    [["--type", "push", "--name", "x", "--packet-size", "32"], "--packet-size"],
    [["--type", "http", "--name", "x", "--url", "https://x", "--mqtt-topic", "t"], "--mqtt-topic"],
    [["--type", "port", "--name", "x", "--hostname", "h", "--port", "1", "--game", "g"], "--game"],
    [["--type", "push", "--name", "x", "--docker-container", "c"], "--docker-container"],
    [["--type", "http", "--name", "x", "--url", "https://x", "--push-token", "t"], "--push-token"],
  ])("a type-specific flag on another type exits 2 before connecting: %p", async (args, word) => {
    const r = await run(sb, ["monitors", "add", ...args], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain(`${word} only applies to --type`);
    expect(kuma.calls).toHaveLength(0);
  });

  test.each(["push", "port", "ping"])(
    "a %s add sends httpBodyEncoding null like the UI's submit",
    async (type) => {
      const extra =
        type === "push"
          ? []
          : type === "port"
            ? ["--hostname", "h", "--port", "80"]
            : ["--hostname", "h"];
      const r = await run(
        sb,
        ["monitors", "add", "--type", type, "--name", `be-${type}`, ...extra],
        creds(kuma.url),
      );
      expect(r.code).toBe(0);
      expect((addCalls()[0]!.args[0] as any).httpBodyEncoding).toBeNull();
    },
  );

  test("an http add keeps the json httpBodyEncoding default", async () => {
    const r = await run(
      sb,
      ["monitors", "add", "--type", "http", "--name", "be-http", "--url", "https://b.example.com"],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).httpBodyEncoding).toBe("json");
  });

  test("a credential-bearing url in --config-file satisfies the url requirement", async () => {
    const userPass = ["op", "pw-fixture"].join(":");
    const url = `https://${userPass}@c.example.com/watched`;
    const f = join(sb.dir, "cfg.json");
    writeFileSync(f, JSON.stringify({ url }));
    const r = await run(
      sb,
      ["monitors", "add", "--type", "http", "--name", "cfg-url", "--config-file", f],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).url).toBe(url);
  });

  test("a --set url satisfies the url requirement without --url", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "set-url",
        "--set",
        "url=https://s.example.com",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).url).toBe("https://s.example.com");
  });

  test("adds default notifications and, for http, the default proxy like the UI", async () => {
    kuma.state.notifications = [
      { id: 6, name: "def", active: true, isDefault: true, userId: 1, config: "{}" },
      { id: 8, name: "other", active: true, isDefault: false, userId: 1, config: "{}" },
    ];
    kuma.state.proxies = [defaultProxy()];
    const r = await run(
      sb,
      ["monitors", "add", "--type", "http", "--name", "d1", "--url", "https://d1.example.com"],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.notificationIDList).toEqual({ "6": true });
    expect(sent.proxyId).toBe(3);
    expect(r.json().notificationIDList).toEqual([6]);
  });

  test("push monitors get default notifications but no proxy", async () => {
    kuma.state.notifications = [
      { id: 6, name: "def", active: true, isDefault: true, userId: 1, config: "{}" },
    ];
    kuma.state.proxies = [defaultProxy()];
    const r = await run(sb, ["monitors", "add", "--type", "push", "--name", "d2"], creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.notificationIDList).toEqual({ "6": true });
    expect(sent.proxyId).toBeNull();
  });

  test("retryInterval follows --interval and timeout is capped at 80% of it", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "fast",
        "--url",
        "https://f.example.com",
        "--interval",
        "30",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.retryInterval).toBe(30);
    expect(sent.timeout).toBe(24);
  });

  test("timeout stays 48 when 80% of --interval is larger", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "slow",
        "--url",
        "https://s.example.com",
        "--interval",
        "300",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.retryInterval).toBe(300);
    expect(sent.timeout).toBe(48);
  });

  test("an explicit --timeout is capped at 80% of the interval too", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "cap",
        "--url",
        "https://c.example.com",
        "--interval",
        "20",
        "--timeout",
        "30",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).timeout).toBe(16);
  });

  test.each([
    ["keyword", ["--url", "https://k.example.com", "--keyword", "ok"]],
    [
      "json-query",
      ["--url", "https://j.example.com", "--json-path", "$.a", "--expected-value", "1"],
    ],
  ])("%s monitors get the default proxy too", async (type, extra) => {
    kuma.state.proxies = [defaultProxy()];
    const r = await run(
      sb,
      ["monitors", "add", "--type", type, "--name", `p-${type}`, ...extra],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).proxyId).toBe(3);
  });

  test("--proxy-id wins over the default proxy", async () => {
    kuma.state.proxies = [defaultProxy(), { ...defaultProxy(), id: 5, default: 0 }];
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "px5",
        "--url",
        "https://x.example.com",
        "--proxy-id",
        "5",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).proxyId).toBe(5);
  });

  test("an empty Primary Base URL falls back to the CLI url", async () => {
    kuma.state.info!.primaryBaseURL = "";
    const r = await run(
      sb,
      ["monitors", "add", "--type", "push", "--name", "pb0"],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect(r.json().pushUrl.startsWith(`${kuma.url}/api/push/`)).toBe(true);
  });

  test("pushUrl encodes the token as a path segment and add sends it unchanged", async () => {
    const r = await run(
      sb,
      ["monitors", "add", "--type", "push", "--name", "enc", "--push-token", "a#b/c"],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect(r.json().pushUrl).toBe(`${kuma.url}/api/push/a%23b%2Fc?status=up&msg=OK&ping=`);
    expect((addCalls()[0]!.args[0] as any).pushToken).toBe("a#b/c");
  });

  test("pushUrl uses the Primary Base URL from info when it is set", async () => {
    kuma.state.info!.primaryBaseURL = "https://status.example.org/";
    const r = await run(sb, ["monitors", "add", "--type", "push", "--name", "pb"], creds(kuma.url));
    expect(r.code).toBe(0);
    const out = r.json();
    expect(out.pushUrl).toBe(
      `https://status.example.org/api/push/${out.pushToken}?status=up&msg=OK&ping=`,
    );
    // info already carries primaryBaseURL, so no getSettings round trip
    expect(kuma.calls.filter((c) => c.event === "getSettings")).toHaveLength(0);
  });

  test("pushUrl masks a password in the Primary Base URL", async () => {
    kuma.state.info!.primaryBaseURL = "https://user:s3cret@status.example.org/";
    const r = await run(sb, ["monitors", "add", "--type", "push", "--name", "pb"], creds(kuma.url));
    expect(r.code).toBe(0);
    const out = r.json();
    expect(out.pushUrl).toBe(
      `https://***@status.example.org/api/push/${out.pushToken}?status=up&msg=OK&ping=`,
    );
    expect(r.stdout).not.toContain("s3cret");
  });

  test("pushUrl keeps a dot-segment token when the base URL is masked", async () => {
    kuma.state.info!.primaryBaseURL = "https://user:s3cret@status.example.org/kuma/";
    const r = await run(
      sb,
      ["monitors", "add", "--type", "push", "--name", "pb", "--push-token", ".."],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect(r.json().pushUrl).toBe(
      "https://***@status.example.org/kuma/api/push/..?status=up&msg=OK&ping=",
    );
  });

  test("pushUrl masks a password in the CLI url when no Primary Base URL is set", async () => {
    const withAuth = kuma.url.replace("://", "://user:s3cret@");
    const r = await run(sb, ["monitors", "add", "--type", "push", "--name", "pb"], creds(withAuth));
    expect(r.code).toBe(0);
    const out = r.json();
    expect(out.pushUrl).toBe(
      `${kuma.url.replace("://", "://***@")}/api/push/${out.pushToken}?status=up&msg=OK&ping=`,
    );
    expect(r.stdout).not.toContain("s3cret");
  });

  test.each([
    [["--type", "push", "--name", "x", "--push-token", ""], "--push-token"],
    [["--type", "push", "--name", "x", "--interval", ""], "--interval"],
    [["--type", "push", "--name", "x", "--max-retries", " "], "--max-retries"],
    [["--type", "push", "--name", "x", "--interval", "0"], "--interval"],
    [["--type", "push", "--name", "x", "--retry-interval", "-5"], "--retry-interval"],
    [["--type", "push", "--name", "x", "--max-retries", "1.5"], "--max-retries"],
    [["--type", "push", "--name", "x", "--resend-interval", "-1"], "--resend-interval"],
    [["--type", "push", "--name", "x", "--timeout", "-1"], "--timeout"],
    // Number() would take these; CLI numbers are decimal literals only
    [["--type", "push", "--name", "x", "--interval", "0x10"], "--interval"],
    [["--type", "push", "--name", "x", "--interval", "1e2"], "--interval"],
    [["--type", "push", "--name", "x", "--retry-interval", "0x10"], "--retry-interval"],
    [["--type", "push", "--name", "x", "--max-retries", "1e2"], "--max-retries"],
    [["--type", "push", "--name", "x", "--resend-interval", "0x10"], "--resend-interval"],
    [["--type", "push", "--name", "x", "--timeout", "1e2"], "--timeout"],
    [
      ["--type", "ping", "--name", "x", "--hostname", "h", "--packet-size", "0x10"],
      "--packet-size",
    ],
    [
      ["--type", "ping", "--name", "x", "--hostname", "h", "--packet-size", "65501"],
      "--packet-size",
    ],
    [["--type", "port", "--name", "x", "--hostname", "h", "--port", "1e2"], "--port"],
  ])("empty or out-of-range values exit 2 before connecting: %p", async (args, word) => {
    const r = await run(sb, ["monitors", "add", ...args], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain(word);
    expect(kuma.calls).toHaveLength(0);
  });

  test("Kuma's refusal exits 1 with its message", async () => {
    kuma.state.fail.add = "Invalid monitor";
    const r = await run(
      sb,
      ["monitors", "add", "--type", "push", "--name", "bad"],
      creds(kuma.url),
    );
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("Invalid monitor");
  });

  test("ping: sends hostname and packetSize 56 by default", async () => {
    const r = await run(
      sb,
      ["monitors", "add", "--type", "ping", "--name", "p1", "--hostname", "10.0.0.1"],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.hostname).toBe("10.0.0.1");
    expect(sent.packetSize).toBe(56);
    expect(sent.port).toBeUndefined();
  });

  test("ping: --packet-size overrides the default", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "ping",
        "--name",
        "p2",
        "--hostname",
        "10.0.0.1",
        "--packet-size",
        "128",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).packetSize).toBe(128);
  });

  test("ping: --packet-size 65500 is the accepted upper bound", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "ping",
        "--name",
        "p3",
        "--hostname",
        "10.0.0.1",
        "--packet-size",
        "65500",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).packetSize).toBe(65500);
  });

  test("dns: sends hostname, resolver 1.1.1.1, type A and port 53", async () => {
    const r = await run(
      sb,
      ["monitors", "add", "--type", "dns", "--name", "d1", "--hostname", "example.com"],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.hostname).toBe("example.com");
    expect(sent.dns_resolve_server).toBe("1.1.1.1");
    expect(sent.dns_resolve_type).toBe("A");
    expect(sent.port).toBe(53);
  });

  test("dns: --dns-resolve-server, --dns-resolve-type and --port are sent", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "dns",
        "--name",
        "d2",
        "--hostname",
        "example.com",
        "--dns-resolve-server",
        "8.8.8.8",
        "--dns-resolve-type",
        "AAAA",
        "--port",
        "5353",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.dns_resolve_server).toBe("8.8.8.8");
    expect(sent.dns_resolve_type).toBe("AAAA");
    expect(sent.port).toBe(5353);
  });

  test("docker: sends docker_container and the docker_host id", async () => {
    kuma.state.dockerHosts = [{ id: 2 }];
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "docker",
        "--name",
        "ctr",
        "--docker-container",
        "web-1",
        "--docker-host",
        "2",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.docker_container).toBe("web-1");
    expect(sent.docker_host).toBe(2);
    expect(sent.hostname).toBeUndefined();
  });

  test("group: sends the common fields and no type-specific ones", async () => {
    const r = await run(
      sb,
      ["monitors", "add", "--type", "group", "--name", "grp"],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.type).toBe("group");
    expect(sent.name).toBe("grp");
    expect(sent.url).toBeNull();
    expect(sent.hostname).toBeUndefined();
    expect(sent.port).toBeUndefined();
  });

  test("steam: sends hostname and port", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "steam",
        "--name",
        "srv",
        "--hostname",
        "game.example.com",
        "--port",
        "27015",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.hostname).toBe("game.example.com");
    expect(sent.port).toBe(27015);
  });

  test("gamedig: sends hostname, port, game and gamedigGivenPortOnly", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "gamedig",
        "--name",
        "mc",
        "--hostname",
        "mc.example.com",
        "--port",
        "25565",
        "--game",
        "minecraft",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.hostname).toBe("mc.example.com");
    expect(sent.port).toBe(25565);
    expect(sent.game).toBe("minecraft");
    expect(sent.gamedigGivenPortOnly).toBe(true);
  });

  test("gamedig: a game alias is accepted and stored as the canonical keys[0]", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "gamedig",
        "--name",
        "mcpe",
        "--hostname",
        "mc.example.com",
        "--port",
        "19132",
        "--game",
        "minecraftpe",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).game).toBe("minecraft");
  });

  test("gamedig: a protocol-* game is accepted without the game list", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "gamedig",
        "--name",
        "valve",
        "--hostname",
        "gs.example.com",
        "--port",
        "27015",
        "--game",
        "protocol-valve",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).game).toBe("protocol-valve");
    expect(kuma.calls.map((c) => c.event)).not.toContain("getGameList");
  });

  test("gamedig: a game outside the server's game list exits 1 before add", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "gamedig",
        "--name",
        "bad",
        "--hostname",
        "gs.example.com",
        "--port",
        "28960",
        "--game",
        "not-a-game",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('game "not-a-game" is not in the server');
    expect(addCalls()).toHaveLength(0);
  });

  test("gamedig: a malformed getGameList response exits 70", async () => {
    kuma.state.getGameListResult = { ok: true };
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "gamedig",
        "--name",
        "bad",
        "--hostname",
        "gs.example.com",
        "--port",
        "28960",
        "--game",
        "minecraft",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(70);
    expect(addCalls()).toHaveLength(0);
  });

  test("gamedig: a gameList entry without keys exits 70", async () => {
    kuma.state.getGameListResult = { ok: true, gameList: [{ pretty: "Minecraft" }] };
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "gamedig",
        "--name",
        "bad",
        "--hostname",
        "gs.example.com",
        "--port",
        "28960",
        "--game",
        "minecraft",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(70);
    expect(addCalls()).toHaveLength(0);
  });

  test("edit --set game is checked against the server's game list", async () => {
    kuma.state.monitors.push({
      ...http(11, "mc"),
      type: "gamedig",
      url: null,
      hostname: "mc.example.com",
      port: 25565,
      game: "minecraft",
    });
    const r = await run(sb, ["monitors", "edit", "11", "--set", "game=nope"], creds(kuma.url));
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('game "nope" is not in the server');
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit keeps a stored game the list no longer offers when it is untouched", async () => {
    kuma.state.monitors.push({
      ...http(11, "old"),
      type: "gamedig",
      url: null,
      hostname: "old.example.com",
      port: 27015,
      game: "delisted",
    });
    const r = await run(sb, ["monitors", "edit", "11", "--set", "name=old2"], creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.game).toBe("delisted");
  });

  test("tailscale-ping on a container server exits 2 before add", async () => {
    kuma.state.info!.isContainer = true;
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "tailscale-ping",
        "--name",
        "ts",
        "--hostname",
        "node.tailnet.ts.net",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("tailscale-ping is not available");
    expect(addCalls()).toHaveLength(0);
  });

  test("edit --set type=tailscale-ping on a container server exits 2", async () => {
    kuma.state.info!.isContainer = true;
    const r = await run(
      sb,
      [
        "monitors",
        "edit",
        "7",
        "--set",
        "type=tailscale-ping",
        "--set",
        "hostname=node.tailnet.ts.net",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("tailscale-ping is not available");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("tailscale-ping: sends hostname only", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "tailscale-ping",
        "--name",
        "ts",
        "--hostname",
        "node.tailnet.ts.net",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.hostname).toBe("node.tailnet.ts.net");
    expect(sent.port).toBeUndefined();
  });

  test("grpc-keyword: sends the gRPC fields and reads --grpc-protobuf from a file", async () => {
    const proto = join(sb.dir, "health.proto");
    writeFileSync(
      proto,
      'syntax = "proto3";\n\nservice Health {\n  rpc Check(HealthCheckRequest) returns (HealthCheckResponse);\n}\n',
    );
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "grpc-keyword",
        "--name",
        "grpc1",
        "--grpc-url",
        "grpc.example.com:443",
        "--keyword",
        "SERVING",
        "--grpc-service-name",
        "Health",
        "--grpc-method",
        "check",
        "--grpc-protobuf",
        proto,
        "--grpc-enable-tls",
        "--invert-keyword",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.type).toBe("grpc-keyword");
    expect(sent.url).toBeNull();
    expect(sent.grpcUrl).toBe("grpc.example.com:443");
    expect(sent.keyword).toBe("SERVING");
    expect(sent.invertKeyword).toBe(true);
    expect(sent.grpcServiceName).toBe("Health");
    expect(sent.grpcMethod).toBe("check");
    expect(sent.grpcProtobuf).toContain("service Health");
    expect(sent.grpcEnableTls).toBe(true);
    expect(sent.grpcBody).toBe("{}");
  });

  test("grpc-keyword: grpcBody comes from --config-file when given", async () => {
    const proto = join(sb.dir, "health.proto");
    writeFileSync(proto, 'syntax = "proto3";\n');
    const f = join(sb.dir, "grpc.json");
    writeFileSync(f, JSON.stringify({ grpcBody: '{"k":"v"}' }));
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "grpc-keyword",
        "--name",
        "grpc-body",
        "--grpc-url",
        "h:1",
        "--keyword",
        "k",
        "--grpc-service-name",
        "S",
        "--grpc-method",
        "m",
        "--grpc-protobuf",
        proto,
        "--config-file",
        f,
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).grpcBody).toBe('{"k":"v"}');
  });

  test("grpc-keyword: grpcEnableTls and invertKeyword stay unset without the flags", async () => {
    const proto = join(sb.dir, "health.proto");
    writeFileSync(proto, 'syntax = "proto3";\n');
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "grpc-keyword",
        "--name",
        "grpc2",
        "--grpc-url",
        "grpc.example.com:443",
        "--keyword",
        "SERVING",
        "--grpc-service-name",
        "Health",
        "--grpc-method",
        "check",
        "--grpc-protobuf",
        proto,
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.grpcEnableTls).toBeUndefined();
    expect(sent.invertKeyword).toBeUndefined();
    expect(sent.grpcBody).toBe("{}");
  });

  test("grpc-keyword: --set grpcProtobuf=null exits 2 before sending", async () => {
    const proto = join(sb.dir, "health.proto");
    writeFileSync(proto, 'syntax = "proto3";\n');
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "grpc-keyword",
        "--name",
        "x",
        "--grpc-url",
        "h:1",
        "--keyword",
        "k",
        "--grpc-service-name",
        "S",
        "--grpc-method",
        "m",
        "--grpc-protobuf",
        proto,
        "--set",
        "grpcProtobuf=null",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("grpcProtobuf");
    expect(addCalls()).toHaveLength(0);
  });

  test.each([
    ["empty", ""],
    ["not JSON", "not json"],
    ["null", null],
  ])("grpc-keyword: --config-file grpcBody=%s exits 2 before sending", async (_l, body) => {
    const proto = join(sb.dir, "p.proto");
    writeFileSync(proto, 'syntax = "proto3";\n');
    const f = join(sb.dir, "grpc.json");
    writeFileSync(f, JSON.stringify({ grpcBody: body }));
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "grpc-keyword",
        "--name",
        "x",
        "--grpc-url",
        "h:1",
        "--keyword",
        "k",
        "--grpc-service-name",
        "S",
        "--grpc-method",
        "m",
        "--grpc-protobuf",
        proto,
        "--config-file",
        f,
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("grpcBody");
    expect(addCalls()).toHaveLength(0);
  });

  test("keyword: --invert-keyword is sent", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "keyword",
        "--name",
        "kw-inv",
        "--url",
        "https://kw.example.com",
        "--keyword",
        "Welcome",
        "--invert-keyword",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).invertKeyword).toBe(true);
  });

  test("real-browser: sends the url like http", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "real-browser",
        "--name",
        "rb1",
        "--url",
        "https://rb.example.com",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.type).toBe("real-browser");
    expect(sent.url).toBe("https://rb.example.com");
  });

  test("mqtt: sends hostname, port, topic and the optional fields", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "mqtt",
        "--name",
        "mq1",
        "--hostname",
        "mqtt.example.com",
        "--port",
        "1883",
        "--mqtt-topic",
        "sensors/#",
        "--mqtt-username",
        "u1",
        "--mqtt-success-message",
        "ok",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.hostname).toBe("mqtt.example.com");
    expect(sent.port).toBe(1883);
    expect(sent.mqttTopic).toBe("sensors/#");
    expect(sent.mqttUsername).toBe("u1");
    expect(sent.mqttSuccessMessage).toBe("ok");
    expect(sent.mqttPassword).toBe("");
  });

  test("mqtt: the optional fields stay at the UI defaults without the flags", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "mqtt",
        "--name",
        "mq2",
        "--hostname",
        "mqtt.example.com",
        "--port",
        "1883",
        "--mqtt-topic",
        "t",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.mqttUsername).toBe("");
    expect(sent.mqttPassword).toBe("");
    expect(sent.mqttSuccessMessage).toBe("");
  });

  test("kafka-producer: sends brokers, topic, message and the optional flags", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "kafka-producer",
        "--name",
        "kf1",
        "--kafka-producer-broker",
        "kafka1:9092",
        "--kafka-producer-broker",
        "kafka2:9093",
        "--kafka-producer-topic",
        "uptime",
        "--kafka-producer-message",
        "ping",
        "--kafka-producer-ssl",
        "--kafka-producer-allow-auto-topic-creation",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.type).toBe("kafka-producer");
    expect(sent.kafkaProducerBrokers).toEqual(["kafka1:9092", "kafka2:9093"]);
    expect(sent.kafkaProducerTopic).toBe("uptime");
    expect(sent.kafkaProducerMessage).toBe("ping");
    expect(sent.kafkaProducerSsl).toBe(true);
    expect(sent.kafkaProducerAllowAutoTopicCreation).toBe(true);
    expect(sent.kafkaProducerSaslOptions).toEqual({ mechanism: "None" });
  });

  test("kafka-producer: ssl and auto-topic-creation stay false without the flags", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "kafka-producer",
        "--name",
        "kf2",
        "--kafka-producer-broker",
        "kafka1:9092",
        "--kafka-producer-topic",
        "uptime",
        "--kafka-producer-message",
        "ping",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.kafkaProducerSsl).toBe(false);
    expect(sent.kafkaProducerAllowAutoTopicCreation).toBe(false);
    expect(sent.kafkaProducerSaslOptions).toEqual({ mechanism: "None" });
  });

  test("kafka-producer: SASL options come from --config-file", async () => {
    const f = join(sb.dir, "kafka.json");
    writeFileSync(
      f,
      JSON.stringify({
        kafkaProducerSaslOptions: { mechanism: "plain", username: "u", password: "p" },
      }),
    );
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "kafka-producer",
        "--name",
        "kf3",
        "--kafka-producer-broker",
        "kafka1:9092",
        "--kafka-producer-topic",
        "uptime",
        "--kafka-producer-message",
        "ping",
        "--config-file",
        f,
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.kafkaProducerSaslOptions).toEqual({
      mechanism: "plain",
      username: "u",
      password: "p",
    });
  });

  test.each([
    ["null", { kafkaProducerSaslOptions: null }, "must be an object"],
    ["a string", { kafkaProducerSaslOptions: "x" }, "must be an object"],
    ["an array", { kafkaProducerSaslOptions: ["plain"] }, "must be an object"],
    ["no mechanism", { kafkaProducerSaslOptions: {} }, "mechanism must be one of"],
    [
      "a bad mechanism",
      { kafkaProducerSaslOptions: { mechanism: "oauth" } },
      "mechanism must be one of",
    ],
  ])(
    "kafka-producer: SASL options as %s exits 2 before connecting",
    async (_label, config, word) => {
      const f = join(sb.dir, "kafka-sasl.json");
      writeFileSync(f, JSON.stringify(config));
      const r = await run(
        sb,
        [
          "monitors",
          "add",
          "--type",
          "kafka-producer",
          "--name",
          "x",
          "--kafka-producer-broker",
          "kafka1:9092",
          "--kafka-producer-topic",
          "t",
          "--kafka-producer-message",
          "m",
          "--config-file",
          f,
        ],
        creds(kuma.url),
      );
      expect(r.code).toBe(2);
      expect(r.stderr).toContain("kafkaProducerSaslOptions");
      expect(r.stderr).toContain(word);
      expect(kuma.calls).toHaveLength(0);
    },
  );

  test.each([
    "kafka1",
    "h:abc",
    "h:0",
    "h:70000",
    ":1",
    "h:",
    "::1:9092",
    "[::1]:9092",
    "a:1:2",
    "h:1e3",
  ])(
    "kafka-producer: broker %s that is not host:port exits 2 before connecting",
    async (broker) => {
      const r = await run(
        sb,
        [
          "monitors",
          "add",
          "--type",
          "kafka-producer",
          "--name",
          "x",
          "--kafka-producer-broker",
          broker,
          "--kafka-producer-topic",
          "t",
          "--kafka-producer-message",
          "m",
        ],
        creds(kuma.url),
      );
      expect(r.code).toBe(2);
      expect(r.stderr).toContain("--kafka-producer-broker");
      expect(kuma.calls).toHaveLength(0);
    },
  );

  test("kafka-producer: a hatch broker overrides the flag and a bad one exits 2", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "kafka-producer",
        "--name",
        "x",
        "--kafka-producer-broker",
        "k:9092",
        "--kafka-producer-topic",
        "t",
        "--kafka-producer-message",
        "m",
        "--set",
        'kafkaProducerBrokers=["nohost"]',
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("kafkaProducerBrokers");
    expect(r.stderr).toContain("host:port");
    expect(kuma.calls).toHaveLength(0);
  });

  test("radius: sends hostname, the 1812 default port and the station ids", async () => {
    const f = join(sb.dir, "radius.json");
    writeFileSync(f, JSON.stringify({ radiusPassword: "pw", radiusSecret: "sec" }));
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "radius",
        "--name",
        "rad1",
        "--hostname",
        "radius.example.com",
        "--radius-username",
        "user1",
        "--radius-called-station-id",
        "00-11-22",
        "--radius-calling-station-id",
        "aa-bb-cc",
        "--config-file",
        f,
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.type).toBe("radius");
    expect(sent.hostname).toBe("radius.example.com");
    expect(sent.port).toBe(1812);
    expect(sent.radiusUsername).toBe("user1");
    expect(sent.radiusPassword).toBe("pw");
    expect(sent.radiusSecret).toBe("sec");
    expect(sent.radiusCalledStationId).toBe("00-11-22");
    expect(sent.radiusCallingStationId).toBe("aa-bb-cc");
  });

  test("radius: --port overrides the 1812 default", async () => {
    const f = join(sb.dir, "radius.json");
    writeFileSync(f, JSON.stringify({ radiusPassword: "pw", radiusSecret: "sec" }));
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "radius",
        "--name",
        "rad2",
        "--hostname",
        "radius.example.com",
        "--port",
        "1813",
        "--radius-username",
        "user1",
        "--radius-called-station-id",
        "c",
        "--radius-calling-station-id",
        "d",
        "--config-file",
        f,
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).port).toBe(1813);
  });

  test("radius: --port abc exits 2 before connecting", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "radius",
        "--name",
        "x",
        "--hostname",
        "h",
        "--port",
        "abc",
        "--radius-username",
        "u",
        "--radius-called-station-id",
        "c",
        "--radius-calling-station-id",
        "d",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("--port");
    expect(kuma.calls).toHaveLength(0);
  });

  test("radius: missing the config-file secrets exits 2 before sending", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "radius",
        "--name",
        "x",
        "--hostname",
        "h",
        "--radius-username",
        "u",
        "--radius-called-station-id",
        "c",
        "--radius-calling-station-id",
        "d",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("radiusPassword");
    expect(addCalls()).toHaveLength(0);
  });

  test("radius: --config-file with radiusPassword but no radiusSecret exits 2", async () => {
    const f = join(sb.dir, "radius.json");
    writeFileSync(f, JSON.stringify({ radiusPassword: "pw" }));
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "radius",
        "--name",
        "x",
        "--hostname",
        "h",
        "--radius-username",
        "u",
        "--radius-called-station-id",
        "c",
        "--radius-calling-station-id",
        "d",
        "--config-file",
        f,
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("radiusSecret");
    expect(addCalls()).toHaveLength(0);
  });

  test.each(["radiusCalledStationId", "radiusCallingStationId"])(
    "radius: --set %s=null exits 2 even with the secrets in --config-file",
    async (field) => {
      const f = join(sb.dir, "radius.json");
      writeFileSync(f, JSON.stringify({ radiusPassword: "pw", radiusSecret: "sec" }));
      const r = await run(
        sb,
        [
          "monitors",
          "add",
          "--type",
          "radius",
          "--name",
          "x",
          "--hostname",
          "h",
          "--radius-username",
          "u",
          "--radius-called-station-id",
          "c",
          "--radius-calling-station-id",
          "d",
          "--config-file",
          f,
          "--set",
          `${field}=null`,
        ],
        creds(kuma.url),
      );
      expect(r.code).toBe(2);
      expect(r.stderr).toContain(field);
      expect(addCalls()).toHaveLength(0);
    },
  );

  test("--grpc-protobuf with a missing file exits 2 before connecting", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "grpc-keyword",
        "--name",
        "x",
        "--grpc-url",
        "h:1",
        "--keyword",
        "k",
        "--grpc-service-name",
        "S",
        "--grpc-method",
        "m",
        "--grpc-protobuf",
        join(sb.dir, "nope.proto"),
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("--grpc-protobuf");
    expect(kuma.calls).toHaveLength(0);
  });

  test.each([
    [["--type", "ping", "--name", "x"], "--hostname"],
    [["--type", "dns", "--name", "x"], "--hostname"],
    [["--type", "docker", "--name", "x"], "--docker-container"],
    [["--type", "docker", "--name", "x", "--docker-container", "c"], "--docker-host"],
    [["--type", "steam", "--name", "x", "--hostname", "h"], "--port"],
    [["--type", "steam", "--name", "x", "--port", "1"], "--hostname"],
    [["--type", "gamedig", "--name", "x", "--hostname", "h", "--port", "1"], "--game"],
    [["--type", "gamedig", "--name", "x", "--hostname", "h", "--game", "g"], "--port"],
    [["--type", "tailscale-ping", "--name", "x"], "--hostname"],
    [["--type", "real-browser", "--name", "x"], "--url"],
    [["--type", "grpc-keyword", "--name", "x"], "--keyword"],
    [["--type", "grpc-keyword", "--name", "x", "--keyword", "k"], "--grpc-url"],
    [
      ["--type", "grpc-keyword", "--name", "x", "--keyword", "k", "--grpc-url", "h:1"],
      "--grpc-service-name",
    ],
    [
      [
        "--type",
        "grpc-keyword",
        "--name",
        "x",
        "--keyword",
        "k",
        "--grpc-url",
        "h:1",
        "--grpc-service-name",
        "S",
      ],
      "--grpc-method",
    ],
    [
      [
        "--type",
        "grpc-keyword",
        "--name",
        "x",
        "--keyword",
        "k",
        "--grpc-url",
        "h:1",
        "--grpc-service-name",
        "S",
        "--grpc-method",
        "m",
      ],
      "--grpc-protobuf",
    ],
    [["--type", "mqtt", "--name", "x"], "--hostname"],
    [["--type", "mqtt", "--name", "x", "--hostname", "h"], "--port"],
    [["--type", "mqtt", "--name", "x", "--hostname", "h", "--port", "1883"], "--mqtt-topic"],
    [["--type", "kafka-producer", "--name", "x"], "--kafka-producer-broker"],
    [
      ["--type", "kafka-producer", "--name", "x", "--kafka-producer-broker", "h:1"],
      "--kafka-producer-topic",
    ],
    [
      [
        "--type",
        "kafka-producer",
        "--name",
        "x",
        "--kafka-producer-broker",
        "h:1",
        "--kafka-producer-topic",
        "t",
      ],
      "--kafka-producer-message",
    ],
    [["--type", "radius", "--name", "x"], "--hostname"],
    [["--type", "radius", "--name", "x", "--hostname", "h"], "--radius-username"],
    [
      ["--type", "radius", "--name", "x", "--hostname", "h", "--radius-username", "u"],
      "--radius-called-station-id",
    ],
    [
      [
        "--type",
        "radius",
        "--name",
        "x",
        "--hostname",
        "h",
        "--radius-username",
        "u",
        "--radius-called-station-id",
        "c",
      ],
      "--radius-calling-station-id",
    ],
  ])("missing required options exit 2 before connecting: %p", async (args, word) => {
    const r = await run(sb, ["monitors", "add", ...args], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain(word);
    expect(kuma.calls).toHaveLength(0);
  });

  test("--type docker without --docker-host exits 2 before connecting", async () => {
    const r = await run(
      sb,
      ["monitors", "add", "--type", "docker", "--name", "x", "--docker-container", "c"],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("--type docker requires --docker-host");
    expect(kuma.calls).toHaveLength(0);
  });

  test("--set beats --config-file which beats typed flags which beat the defaults", async () => {
    const f = join(sb.dir, "add.json");
    writeFileSync(f, JSON.stringify({ interval: 90, maxretries: 7, resendInterval: 5 }));
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "prec",
        "--url",
        "https://p.example.com",
        "--interval",
        "120",
        "--max-retries",
        "9",
        "--resend-interval",
        "8",
        "--config-file",
        f,
        "--set",
        "interval=45",
        "--set",
        "maxretries=2",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.interval).toBe(45);
    expect(sent.maxretries).toBe(2);
    expect(sent.resendInterval).toBe(5);
  });

  test("--set with a key that is not a monitor field exits 2 before connecting", async () => {
    const r = await run(
      sb,
      ["monitors", "add", "--type", "push", "--name", "x", "--set", "bogus=1"],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("bogus");
    expect(kuma.calls).toHaveLength(0);
  });

  test("--config-file with a key that is not a monitor field exits 2 before connecting", async () => {
    const f = join(sb.dir, "bad.json");
    writeFileSync(f, JSON.stringify({ bogus: 1 }));
    const r = await run(
      sb,
      ["monitors", "add", "--type", "push", "--name", "x", "--config-file", f],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("bogus");
    expect(kuma.calls).toHaveLength(0);
  });

  test.each([["id=1"], ["type=ping"], ["name=other"]])(
    "--set %s is refused before connecting",
    async (set) => {
      const r = await run(
        sb,
        ["monitors", "add", "--type", "push", "--name", "x", "--set", set],
        creds(kuma.url),
      );
      expect(r.code).toBe(2);
      expect(r.stderr).toContain(set.split("=")[0]!);
      expect(kuma.calls).toHaveLength(0);
    },
  );

  test("--config-file cannot set type", async () => {
    const f = join(sb.dir, "typed.json");
    writeFileSync(f, JSON.stringify({ type: "ping" }));
    const r = await run(
      sb,
      ["monitors", "add", "--type", "push", "--name", "x", "--config-file", f],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("type");
    expect(kuma.calls).toHaveLength(0);
  });

  test.each([
    ["basic_auth_pass=x"],
    ["oauth_client_secret=x"],
    ["tlsKey=x"],
    ["headers=x"],
    ["body=x"],
    ["grpcBody=x"],
    ["grpcMetadata=x"],
    ["mqttPassword=x"],
    ["radiusPassword=x"],
    ["radiusSecret=x"],
    ["databaseConnectionString=x"],
    ["kafkaProducerSaslOptions={}"],
  ])("--set %s would put a secret in argv and exits 2", async (set) => {
    const r = await run(
      sb,
      ["monitors", "add", "--type", "push", "--name", "x", "--set", set],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("--config-file");
    expect(kuma.calls).toHaveLength(0);
  });

  test.each([
    "url=https://u:p@example.com",
    "url=ftp://u:p@example.com/x",
    "url=u:p@example.com",
    "url=https://tok123@example.com",
  ])("--set %s would put credentials in argv and exits 2", async (set) => {
    const r = await run(
      sb,
      ["monitors", "add", "--type", "http", "--name", "x", "--url", "https://x", "--set", set],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("--config-file");
    expect(kuma.calls).toHaveLength(0);
  });

  test("a url carrying credentials is accepted through --config-file", async () => {
    const f = join(sb.dir, "url-creds.json");
    writeFileSync(f, JSON.stringify({ url: "https://u:p@example.com" }));
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "x",
        "--url",
        "https://x.example.com",
        "--config-file",
        f,
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).url).toBe("https://u:p@example.com");
  });

  test("the --url flag refuses a credentialed url like --set does", async () => {
    const r = await run(
      sb,
      ["monitors", "add", "--type", "http", "--name", "x", "--url", "https://u:p@example.com"],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("--config-file");
    expect(kuma.calls).toHaveLength(0);
  });

  test("a url with @ only in its path is accepted through --set", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "x",
        "--url",
        "https://x.example.com",
        "--set",
        "url=https://example.com/@user",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).url).toBe("https://example.com/@user");
  });

  test("a plain url through --set is accepted", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "x",
        "--url",
        "https://x",
        "--set",
        "url=https://plain.example.com",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).url).toBe("https://plain.example.com");
  });

  // A 2.x-only field passes the pre-connect allowlist but is refused once the
  // server reports 1.x: 1.23's add would fail on the unknown column
  test("a Kuma 2.x field in --config-file exits 2 on a 1.x server before add", async () => {
    const f = join(sb.dir, "ssh.json");
    writeFileSync(f, JSON.stringify({ sshPassword: ["s", "x"].join("-") }));
    const r = await run(
      sb,
      ["monitors", "add", "--type", "push", "--name", "x", "--config-file", f],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('"sshPassword" needs Uptime Kuma >= 2.5.4');
    expect(r.stderr).toContain("1.23.17");
    expect(addCalls()).toHaveLength(0);
  });

  // The Kuma 2.x secret fields are monitor fields on 2.x, so the secret check
  // points at --config-file like the 1.23 secret fields do
  test.each([
    "bearer_token",
    "gamedigToken",
    "rabbitmqPassword",
    "sshPassword",
    "sshPrivateKey",
    "sshPassphrase",
  ])("--set %s=... exits 2 for the Kuma 2.x secret fields", async (key) => {
    const r = await run(
      sb,
      ["monitors", "add", "--type", "push", "--name", "x", "--set", `${key}=x`],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("--config-file");
    expect(kuma.calls).toHaveLength(0);
  });

  test("a secret field is accepted through --config-file", async () => {
    const f = join(sb.dir, "sec.json");
    writeFileSync(f, JSON.stringify({ mqttPassword: "cfg-secret-value" }));
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "sec",
        "--url",
        "https://s.example.com",
        "--config-file",
        f,
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).mqttPassword).toBe("cfg-secret-value");
  });

  test("--parent sends an existing group id", async () => {
    kuma.state.monitors.push(group(20, "grp"));
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "ping",
        "--name",
        "child",
        "--hostname",
        "127.0.0.1",
        "--parent",
        "20",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).parent).toBe(20);
  });

  test("--parent rejects a monitor that is not a group", async () => {
    const r = await run(
      sb,
      ["monitors", "add", "--type", "ping", "--name", "c2", "--hostname", "h", "--parent", "7"],
      creds(kuma.url),
    );
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("monitor 7 is not a group");
    expect(addCalls()).toHaveLength(0);
  });

  test("--parent rejects an unknown monitor id", async () => {
    const r = await run(
      sb,
      ["monitors", "add", "--type", "ping", "--name", "c3", "--hostname", "h", "--parent", "404"],
      creds(kuma.url),
    );
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("monitor 404 not found");
    expect(addCalls()).toHaveLength(0);
  });

  test("add --parent with --set parent exits 2 before connecting", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "ping",
        "--name",
        "x",
        "--hostname",
        "h",
        "--parent",
        "20",
        "--set",
        "parent=21",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("not both");
    expect(kuma.calls).toHaveLength(0);
  });

  test("add --parent with --config-file parent exits 2 before connecting", async () => {
    const f = join(sb.dir, "add-parent-cfg.json");
    writeFileSync(f, JSON.stringify({ parent: 20 }));
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "ping",
        "--name",
        "x",
        "--hostname",
        "h",
        "--parent",
        "20",
        "--config-file",
        f,
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("not both");
    expect(kuma.calls).toHaveLength(0);
  });

  test("a new monitor type gets the default proxy the UI assigns on add", async () => {
    kuma.state.proxies = [defaultProxy()];
    const r = await run(
      sb,
      ["monitors", "add", "--type", "ping", "--name", "pp", "--hostname", "h"],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).proxyId).toBe(3);
  });

  test("port monitors still get no default proxy", async () => {
    kuma.state.proxies = [defaultProxy()];
    const r = await run(
      sb,
      ["monitors", "add", "--type", "port", "--name", "pt", "--hostname", "h", "--port", "22"],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).proxyId).toBeNull();
  });

  test.each([['pushToken=""'], ["pushToken=null"], ["pushToken=123"], ["pushToken=false"]])(
    "push --set %s exits 2 before connecting",
    async (set) => {
      const r = await run(
        sb,
        ["monitors", "add", "--type", "push", "--name", "x", "--set", set],
        creds(kuma.url),
      );
      expect(r.code).toBe(2);
      expect(r.stderr).toContain("pushToken");
      expect(kuma.calls).toHaveLength(0);
    },
  );

  test("push --config-file with an empty pushToken exits 2 before connecting", async () => {
    const f = join(sb.dir, "pt.json");
    writeFileSync(f, JSON.stringify({ pushToken: "" }));
    const r = await run(
      sb,
      ["monitors", "add", "--type", "push", "--name", "x", "--config-file", f],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("pushToken");
    expect(kuma.calls).toHaveLength(0);
  });

  test("push: the printed pushToken and pushUrl use the merged value that was sent", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "push",
        "--name",
        "x",
        "--push-token",
        "flag-tok",
        "--set",
        'pushToken="set-tok"',
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).pushToken).toBe("set-tok");
    const out = r.json();
    expect(out.pushToken).toBe("set-tok");
    expect(out.pushUrl).toContain("set-tok");
  });

  test("push: --config-file pushToken is sent and printed", async () => {
    const f = join(sb.dir, "pt2.json");
    writeFileSync(f, JSON.stringify({ pushToken: "cfg-tok" }));
    const r = await run(
      sb,
      ["monitors", "add", "--type", "push", "--name", "x", "--config-file", f],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).pushToken).toBe("cfg-tok");
    expect(r.json().pushToken).toBe("cfg-tok");
  });

  test("add --set parent as a numeric string is sent as a number", async () => {
    kuma.state.monitors.push(group(20, "grp"));
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "ping",
        "--name",
        "c",
        "--hostname",
        "h",
        "--set",
        'parent="20"',
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).parent).toBe(20);
  });

  test.each([['parent=""'], ["parent=abc"], ["parent=-1"], ["parent=1.5"]])(
    "add --set %s exits 2 before connecting",
    async (set) => {
      const r = await run(
        sb,
        ["monitors", "add", "--type", "ping", "--name", "x", "--hostname", "h", "--set", set],
        creds(kuma.url),
      );
      expect(r.code).toBe(2);
      expect(r.stderr).toContain("parent");
      expect(kuma.calls).toHaveLength(0);
    },
  );

  test("add --set parent as a JSON empty string names the empty-string error", async () => {
    const r = await run(
      sb,
      ["monitors", "add", "--type", "ping", "--name", "x", "--hostname", "h", "--set", 'parent=""'],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("parent must not be an empty string");
    expect(kuma.calls).toHaveLength(0);
  });

  test("retryInterval and the timeout cap derive from the final interval", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "iv",
        "--url",
        "https://i.example.com",
        "--interval",
        "120",
        "--set",
        "interval=30",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.interval).toBe(30);
    expect(sent.retryInterval).toBe(30);
    expect(sent.timeout).toBe(24);
  });

  test("explicit retryInterval and timeout are kept; the cap uses the final interval", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "iv2",
        "--url",
        "https://i2.example.com",
        "--interval",
        "20",
        "--timeout",
        "30",
        "--set",
        "interval=100",
        "--set",
        "retryInterval=25",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.interval).toBe(100);
    expect(sent.retryInterval).toBe(25);
    expect(sent.timeout).toBe(30);
  });

  test("--config-file interval drives the derived values too", async () => {
    const f = join(sb.dir, "iv.json");
    writeFileSync(f, JSON.stringify({ interval: 45 }));
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "iv3",
        "--url",
        "https://i3.example.com",
        "--config-file",
        f,
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.interval).toBe(45);
    expect(sent.retryInterval).toBe(45);
    expect(sent.timeout).toBe(36);
  });

  test("docker: an unknown --docker-host exits 1 before add", async () => {
    kuma.state.dockerHosts = [{ id: 2 }];
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "docker",
        "--name",
        "ctr2",
        "--docker-container",
        "web-1",
        "--docker-host",
        "9",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("docker host 9 not found");
    expect(addCalls()).toHaveLength(0);
  });

  test("a hatch docker_host is checked against the pushed dockerHostList", async () => {
    kuma.state.dockerHosts = [{ id: 2 }];
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "x",
        "--url",
        "https://x.example.com",
        "--set",
        "docker_host=9",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("docker host 9 not found");
    expect(addCalls()).toHaveLength(0);
  });

  test("a hatch docker_host in the list is sent", async () => {
    kuma.state.dockerHosts = [{ id: 2 }];
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "x",
        "--url",
        "https://x.example.com",
        "--set",
        "docker_host=2",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).docker_host).toBe(2);
  });

  test.each([
    ["interval=abc"],
    ["interval=0"],
    ["interval=-5"],
    ["retryInterval=abc"],
    ["resendInterval=1.5"],
    ["maxretries=-1"],
    ["timeout=-1"],
    ["port=70000"],
    ["port=abc"],
    ["port=[80]"],
    ["packetSize=0"],
    ["packetSize=1.5"],
    ["packetSize=65501"],
    ["proxyId=abc"],
    ["proxyId=0"],
    ["dns_resolve_type=BOGUS"],
    ["docker_host=abc"],
    ["accepted_statuscodes=200-299"],
    ['accepted_statuscodes=["200-299",404]'],
    ['kafkaProducerBrokers="a:9092"'],
  ])("monitors add --set %s exits 2 before connecting", async (set) => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "x",
        "--url",
        "https://x.example.com",
        "--set",
        set,
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain(`${set.split("=")[0]!} must`);
    expect(kuma.calls).toHaveLength(0);
  });

  test("hatch values for typed-flag keys are coerced like the flags", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "x",
        "--url",
        "https://x.example.com",
        "--set",
        'interval="30"',
        "--set",
        'port="8080"',
        "--set",
        'maxretries="4"',
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.interval).toBe(30);
    expect(sent.port).toBe(8080);
    expect(sent.maxretries).toBe(4);
  });

  test("--config-file values get the same validation", async () => {
    const f = join(sb.dir, "badval.json");
    writeFileSync(f, JSON.stringify({ interval: "abc" }));
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "x",
        "--url",
        "https://x.example.com",
        "--config-file",
        f,
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("interval");
    expect(kuma.calls).toHaveLength(0);
  });

  test("an unknown --type exits 2 with the choices error before connecting", async () => {
    const r = await run(sb, ["monitors", "add", "--type", "nope", "--name", "x"], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("nope");
    expect(r.stderr).toContain("choices");
    expect(kuma.calls).toHaveLength(0);
  });

  test("--set active=false is merged into the sent monitor and the output", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "act",
        "--url",
        "https://a.example.com",
        "--set",
        "active=false",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).active).toBe(false);
    expect(r.json().active).toBe(false);
  });

  test("--config-file active=false is merged into the sent monitor and the output", async () => {
    const f = join(sb.dir, "act.json");
    writeFileSync(f, JSON.stringify({ active: false }));
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "act2",
        "--url",
        "https://a2.example.com",
        "--config-file",
        f,
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).active).toBe(false);
    expect(r.json().active).toBe(false);
  });

  test.each([
    ["notificationIDList=[null]"],
    ["notificationIDList=5"],
    ['notificationIDList={"a":true}'],
  ])("monitors add --set %s exits 2 before connecting", async (set) => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "x",
        "--url",
        "https://x.example.com",
        "--set",
        set,
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("notificationIDList");
    expect(kuma.calls).toHaveLength(0);
  });

  test("monitors add --config-file with a bad notificationIDList exits 2 before connecting", async () => {
    const f = join(sb.dir, "nid.json");
    writeFileSync(f, JSON.stringify({ notificationIDList: ["x"] }));
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "x",
        "--url",
        "https://x.example.com",
        "--config-file",
        f,
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("notificationIDList");
    expect(kuma.calls).toHaveLength(0);
  });

  test("add --config-file parent as a numeric string is sent as a number", async () => {
    kuma.state.monitors.push(group(21, "g21"));
    const f = join(sb.dir, "parent.json");
    writeFileSync(f, JSON.stringify({ parent: "21" }));
    const r = await run(
      sb,
      ["monitors", "add", "--type", "ping", "--name", "pc", "--hostname", "h", "--config-file", f],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).parent).toBe(21);
  });

  test("--interval flag loses to --set interval for the derived values", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "iv4",
        "--url",
        "https://i4.example.com",
        "--interval",
        "120",
        "--set",
        "interval=45",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.interval).toBe(45);
    expect(sent.retryInterval).toBe(45);
    expect(sent.timeout).toBe(36);
  });

  test("an explicit --retry-interval is kept when --set changes the interval", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "iv5",
        "--url",
        "https://i5.example.com",
        "--interval",
        "120",
        "--retry-interval",
        "30",
        "--set",
        "interval=45",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.interval).toBe(45);
    expect(sent.retryInterval).toBe(30);
    expect(sent.timeout).toBe(36);
  });

  test("--config-file basic_auth_pass is a real column and is sent", async () => {
    const f = join(sb.dir, "ba.json");
    writeFileSync(f, JSON.stringify({ basic_auth_user: "u", basic_auth_pass: "cfg-bp" }));
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "ba",
        "--url",
        "https://ba.example.com",
        "--config-file",
        f,
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.basic_auth_user).toBe("u");
    expect(sent.basic_auth_pass).toBe("cfg-bp");
  });

  test("docker: --set docker_host=null names the hatch source", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "docker",
        "--name",
        "dnull",
        "--docker-container",
        "c",
        "--docker-host",
        "2",
        "--set",
        "docker_host=null",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("--set docker_host must be a docker host id");
    expect(kuma.calls).toHaveLength(0);
  });

  test("docker: --config-file docker_host=null names the hatch source", async () => {
    const f = join(sb.dir, "dnull.json");
    writeFileSync(f, JSON.stringify({ docker_host: null }));
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "docker",
        "--name",
        "dnull2",
        "--docker-container",
        "c",
        "--docker-host",
        "2",
        "--config-file",
        f,
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("--config-file docker_host must be a docker host id");
    expect(kuma.calls).toHaveLength(0);
  });

  test("--set proxyId=null opts out of the default proxy", async () => {
    kuma.state.proxies = [defaultProxy()];
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "np",
        "--url",
        "https://np.example.com",
        "--set",
        "proxyId=null",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).proxyId).toBeNull();
  });

  test("--set docker_host=null on a non-docker type is sent as null", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "dh",
        "--url",
        "https://dh.example.com",
        "--set",
        "docker_host=null",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).docker_host).toBeNull();
  });

  test("--set timeout=0 exits 2 after connecting: Kuma 1.23 turns it into interval × 800 seconds", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "t0",
        "--url",
        "https://t0.example.com",
        "--set",
        "timeout=0",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("Kuma 1.23 turns 0 into interval × 800 seconds");
    expect(kuma.calls.map((c) => c.event)).toContain("login");
    expect(addCalls()).toHaveLength(0);
  });

  test("--timeout 0 exits 2 after connecting with the same Kuma 1.23 reason", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "t1",
        "--url",
        "https://t1.example.com",
        "--timeout",
        "0",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("Kuma 1.23 turns 0 into interval × 800 seconds");
    expect(kuma.calls.map((c) => c.event)).toContain("login");
    expect(addCalls()).toHaveLength(0);
  });

  test.each([[["--timeout", ""]], [["--timeout", "abc"]], [["--set", 'timeout="abc"']]])(
    "a non-numeric timeout exits 2 before connecting: %p",
    async (extra) => {
      const r = await run(
        sb,
        [
          "monitors",
          "add",
          "--type",
          "http",
          "--name",
          "x",
          "--url",
          "https://x.example.com",
          ...extra,
        ],
        creds(kuma.url),
      );
      expect(r.code).toBe(2);
      expect(r.stderr).toContain("timeout must");
      expect(kuma.calls).toHaveLength(0);
    },
  );

  test("ping: --set hostname=null exits 2 before sending add", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "ping",
        "--name",
        "x",
        "--hostname",
        "h",
        "--set",
        "hostname=null",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("hostname");
    expect(addCalls()).toHaveLength(0);
  });

  test("ping: --config-file hostname null exits 2 before sending add", async () => {
    const f = join(sb.dir, "hn.json");
    writeFileSync(f, JSON.stringify({ hostname: null }));
    const r = await run(
      sb,
      ["monitors", "add", "--type", "ping", "--name", "x", "--hostname", "h", "--config-file", f],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("hostname");
    expect(addCalls()).toHaveLength(0);
  });

  test("docker: --set docker_container empty exits 2 before sending add", async () => {
    kuma.state.dockerHosts = [{ id: 2 }];
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "docker",
        "--name",
        "x",
        "--docker-container",
        "c",
        "--docker-host",
        "2",
        "--set",
        'docker_container=""',
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("docker_container");
    expect(addCalls()).toHaveLength(0);
  });

  test("docker: --config-file docker_container empty exits 2 before sending add", async () => {
    kuma.state.dockerHosts = [{ id: 2 }];
    const f = join(sb.dir, "dc.json");
    writeFileSync(f, JSON.stringify({ docker_container: "" }));
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "docker",
        "--name",
        "x",
        "--docker-container",
        "c",
        "--docker-host",
        "2",
        "--config-file",
        f,
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("docker_container");
    expect(addCalls()).toHaveLength(0);
  });

  test("--set proxyId naming an unknown proxy exits 1 before sending add", async () => {
    kuma.state.proxies = [defaultProxy()];
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "x",
        "--url",
        "https://x.example.com",
        "--set",
        "proxyId=9",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("proxy 9 not found");
    expect(addCalls()).toHaveLength(0);
  });

  test("http: --set url=null exits 2 before sending add", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "x",
        "--url",
        "https://x.example.com",
        "--set",
        "url=null",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("url must be a non-empty string");
    expect(addCalls()).toHaveLength(0);
  });

  test("http: --config-file url empty exits 2 before sending add", async () => {
    const f = join(sb.dir, "ue.json");
    writeFileSync(f, JSON.stringify({ url: "" }));
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "x",
        "--url",
        "https://x.example.com",
        "--config-file",
        f,
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("url must be a non-empty string");
    expect(addCalls()).toHaveLength(0);
  });

  test("port: --set port=null exits 2 before sending add", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "port",
        "--name",
        "x",
        "--hostname",
        "h",
        "--port",
        "80",
        "--set",
        "port=null",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("port must");
    expect(addCalls()).toHaveLength(0);
  });

  test("gamedig: --set game empty exits 2 before sending add", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "gamedig",
        "--name",
        "x",
        "--hostname",
        "h",
        "--port",
        "1",
        "--game",
        "minecraft",
        "--set",
        'game=""',
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("game must be a non-empty string");
    expect(addCalls()).toHaveLength(0);
  });

  test.each([
    [
      [
        "--type",
        "keyword",
        "--name",
        "x",
        "--url",
        "https://x",
        "--keyword",
        "k",
        "--set",
        "keyword=null",
      ],
      "keyword",
    ],
    [
      [
        "--type",
        "json-query",
        "--name",
        "x",
        "--url",
        "https://x",
        "--json-path",
        "$.a",
        "--expected-value",
        "1",
        "--set",
        "jsonPath=null",
      ],
      "jsonPath",
    ],
    [
      [
        "--type",
        "json-query",
        "--name",
        "x",
        "--url",
        "https://x",
        "--json-path",
        "$.a",
        "--expected-value",
        "1",
        "--set",
        "expectedValue=null",
      ],
      "expectedValue",
    ],
    [
      [
        "--type",
        "port",
        "--name",
        "x",
        "--hostname",
        "h",
        "--port",
        "80",
        "--set",
        "hostname=null",
      ],
      "hostname",
    ],
    [
      [
        "--type",
        "steam",
        "--name",
        "x",
        "--hostname",
        "h",
        "--port",
        "1",
        "--set",
        "hostname=null",
      ],
      "hostname",
    ],
    [
      [
        "--type",
        "gamedig",
        "--name",
        "x",
        "--hostname",
        "h",
        "--port",
        "1",
        "--game",
        "minecraft",
        "--set",
        "hostname=null",
      ],
      "hostname",
    ],
    [
      ["--type", "tailscale-ping", "--name", "x", "--hostname", "h", "--set", "hostname=null"],
      "hostname",
    ],
    [
      ["--type", "steam", "--name", "x", "--hostname", "h", "--port", "1", "--set", "port=null"],
      "port must",
    ],
    [
      [
        "--type",
        "gamedig",
        "--name",
        "x",
        "--hostname",
        "h",
        "--port",
        "1",
        "--game",
        "minecraft",
        "--set",
        "port=null",
      ],
      "port must",
    ],
    [
      ["--type", "dns", "--name", "x", "--hostname", "h", "--set", "dns_resolve_server=null"],
      "dns_resolve_server",
    ],
    [
      ["--type", "dns", "--name", "x", "--hostname", "h", "--set", 'dns_resolve_server=""'],
      "dns_resolve_server",
    ],
    [
      [
        "--type",
        "mqtt",
        "--name",
        "x",
        "--hostname",
        "h",
        "--port",
        "1883",
        "--mqtt-topic",
        "t",
        "--set",
        "mqttTopic=null",
      ],
      "mqttTopic",
    ],
    [
      [
        "--type",
        "mqtt",
        "--name",
        "x",
        "--hostname",
        "h",
        "--port",
        "1883",
        "--mqtt-topic",
        "t",
        "--set",
        "hostname=null",
      ],
      "hostname",
    ],
    [
      [
        "--type",
        "mqtt",
        "--name",
        "x",
        "--hostname",
        "h",
        "--port",
        "1883",
        "--mqtt-topic",
        "t",
        "--set",
        "port=null",
      ],
      "port must",
    ],
    [
      ["--type", "real-browser", "--name", "x", "--url", "https://x", "--set", "url=null"],
      "url must be a non-empty string",
    ],
    [
      [
        "--type",
        "kafka-producer",
        "--name",
        "x",
        "--kafka-producer-broker",
        "h:1",
        "--kafka-producer-topic",
        "t",
        "--kafka-producer-message",
        "m",
        "--set",
        "kafkaProducerTopic=null",
      ],
      "kafkaProducerTopic",
    ],
    [
      [
        "--type",
        "kafka-producer",
        "--name",
        "x",
        "--kafka-producer-broker",
        "h:1",
        "--kafka-producer-topic",
        "t",
        "--kafka-producer-message",
        "m",
        "--set",
        "kafkaProducerMessage=null",
      ],
      "kafkaProducerMessage",
    ],
    [
      [
        "--type",
        "kafka-producer",
        "--name",
        "x",
        "--kafka-producer-broker",
        "h:1",
        "--kafka-producer-topic",
        "t",
        "--kafka-producer-message",
        "m",
        "--set",
        "kafkaProducerBrokers=null",
      ],
      "kafkaProducerBrokers",
    ],
    [
      [
        "--type",
        "kafka-producer",
        "--name",
        "x",
        "--kafka-producer-broker",
        "h:1",
        "--kafka-producer-topic",
        "t",
        "--kafka-producer-message",
        "m",
        "--set",
        "kafkaProducerBrokers=[]",
      ],
      "kafkaProducerBrokers",
    ],
    [
      [
        "--type",
        "radius",
        "--name",
        "x",
        "--hostname",
        "h",
        "--radius-username",
        "u",
        "--radius-called-station-id",
        "c",
        "--radius-calling-station-id",
        "d",
        "--set",
        "radiusUsername=null",
      ],
      "radiusUsername",
    ],
  ])("a hatch-nulled required field exits 2 before sending add: %p", async (extra, field) => {
    const r = await run(sb, ["monitors", "add", ...extra], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain(field);
    expect(addCalls()).toHaveLength(0);
  });

  test.each(["grpcUrl", "grpcServiceName", "grpcMethod", "keyword"])(
    "grpc-keyword: --set %s=null exits 2 even with --grpc-protobuf",
    async (field) => {
      const proto = join(sb.dir, "p.proto");
      writeFileSync(proto, 'syntax = "proto3";\n');
      const r = await run(
        sb,
        [
          "monitors",
          "add",
          "--type",
          "grpc-keyword",
          "--name",
          "x",
          "--grpc-url",
          "h:1",
          "--keyword",
          "k",
          "--grpc-service-name",
          "S",
          "--grpc-method",
          "m",
          "--grpc-protobuf",
          proto,
          "--set",
          `${field}=null`,
        ],
        creds(kuma.url),
      );
      expect(r.code).toBe(2);
      expect(r.stderr).toContain(field);
      expect(addCalls()).toHaveLength(0);
    },
  );

  test.each([[["--interval", "19"]], [["--interval", "2073601"]], [["--set", "interval=19"]]])(
    "an interval outside Kuma's 20..2073600 bounds exits 2 after connecting: %p",
    async (extra) => {
      const r = await run(
        sb,
        [
          "monitors",
          "add",
          "--type",
          "http",
          "--name",
          "x",
          "--url",
          "https://x.example.com",
          ...extra,
        ],
        creds(kuma.url),
      );
      expect(r.code).toBe(2);
      expect(r.stderr).toContain("interval must be between 20 and 2073600");
      expect(kuma.calls.map((c) => c.event)).toContain("login");
      expect(addCalls()).toHaveLength(0);
    },
  );

  test("--interval 20 is accepted", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "x",
        "--url",
        "https://x.example.com",
        "--interval",
        "20",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).interval).toBe(20);
  });

  test.each([[["--retry-interval", "19"]], [["--set", "retryInterval=19"]]])(
    "a retryInterval below 20 on Kuma 1.x exits 2 after connecting: %p",
    async (extra) => {
      const r = await run(
        sb,
        [
          "monitors",
          "add",
          "--type",
          "http",
          "--name",
          "x",
          "--url",
          "https://x.example.com",
          ...extra,
        ],
        creds(kuma.url),
      );
      expect(r.code).toBe(2);
      expect(r.stderr).toContain("must be at least 20 seconds on Uptime Kuma 1.x");
      expect(addCalls()).toHaveLength(0);
    },
  );

  test("--retry-interval 20 is accepted on Kuma 1.x", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "x",
        "--url",
        "https://x.example.com",
        "--retry-interval",
        "20",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    expect((addCalls()[0]!.args[0] as any).retryInterval).toBe(20);
  });

  test.each([
    ["interval", ["--interval", "1.5"]],
    ["interval", ["--set", "interval=1.5"]],
    ["retryInterval", ["--retry-interval", "25.5"]],
    ["retryInterval", ["--set", "retryInterval=25.5"]],
  ])("a non-integer %s exits 2 after connecting: %p", async (_field, extra) => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "x",
        "--url",
        "https://x.example.com",
        ...extra,
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("must be an integer number of seconds");
    expect(addCalls()).toHaveLength(0);
  });

  test.each([
    [["--interval", "abc"], "interval=60"],
    [["--retry-interval", "abc"], "retryInterval=30"],
    [["--timeout", "abc"], "timeout=10"],
  ])("a bad timing flag exits 2 even when a hatch overrides it: %p", async (flagArgs, hatch) => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "x",
        "--url",
        "https://x.example.com",
        ...flagArgs,
        "--set",
        hatch,
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(kuma.calls).toHaveLength(0);
    expect(addCalls()).toHaveLength(0);
  });

  test("--set url with a non-string value exits 2 before connecting", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "x",
        "--url",
        "https://x.example.com",
        "--set",
        'url=["https://u:p@example.com"]',
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("url must be a string or null");
    expect(kuma.calls).toHaveLength(0);
  });

  test('--expected-value "" exits 2 before connecting', async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "json-query",
        "--name",
        "x",
        "--url",
        "https://x.example.com",
        "--json-path",
        "$.a",
        "--expected-value",
        "",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("expectedValue must be a non-empty string");
    expect(kuma.calls).toHaveLength(0);
  });

  test("add --type http with dns_resolve_server null is sent: only dns requires it", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "x",
        "--url",
        "https://x.example.com",
        "--set",
        "dns_resolve_server=null",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.dns_resolve_server).toBeNull();
  });

  test.each([
    ["sqlserver", "Server=db,1433;Database=x;User Id=u;Password=p;"],
    ["postgres", "postgres://u:p@db:5432/x"],
    ["mysql", "mysql://u:p@db:3306/x"],
    ["mongodb", "mongodb://u:p@db:27017/x"],
    ["redis", "redis://:p@cache:6379"],
  ])("database type %s sends the connection string from --config-file", async (type, conn) => {
    const f = join(sb.dir, `db-${type}.json`);
    writeFileSync(f, JSON.stringify({ databaseConnectionString: conn }));
    const r = await run(
      sb,
      ["monitors", "add", "--type", type, "--name", `db-${type}`, "--config-file", f],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.type).toBe(type);
    expect(sent.databaseConnectionString).toBe(conn);
    expect(sent.databaseQuery).toBeUndefined();
  });

  test.each(["sqlserver", "postgres", "mysql"])("%s: --database-query is sent", async (type) => {
    const f = join(sb.dir, `dbq-${type}.json`);
    writeFileSync(f, JSON.stringify({ databaseConnectionString: "conn" }));
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        type,
        "--name",
        `dbq-${type}`,
        "--database-query",
        "SELECT 1",
        "--config-file",
        f,
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.databaseConnectionString).toBe("conn");
    expect(sent.databaseQuery).toBe("SELECT 1");
  });

  test.each(["redis", "mongodb"])(
    "%s: --database-query is refused like the other type-specific flags",
    async (type) => {
      const f = join(sb.dir, `dbnq-${type}.json`);
      writeFileSync(f, JSON.stringify({ databaseConnectionString: "conn" }));
      const r = await run(
        sb,
        [
          "monitors",
          "add",
          "--type",
          type,
          "--name",
          `dbnq-${type}`,
          "--database-query",
          "SELECT 1",
          "--config-file",
          f,
        ],
        creds(kuma.url),
      );
      expect(r.code).toBe(2);
      expect(r.stderr).toContain("--database-query");
      expect(addCalls()).toHaveLength(0);
    },
  );

  test("mysql: the password field radiusPassword comes from --config-file", async () => {
    const f = join(sb.dir, "mysql-pw.json");
    writeFileSync(
      f,
      JSON.stringify({ databaseConnectionString: "mysql://u@db/x", radiusPassword: "mysql-pw" }),
    );
    const r = await run(
      sb,
      ["monitors", "add", "--type", "mysql", "--name", "my1", "--config-file", f],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.radiusPassword).toBe("mysql-pw");
  });

  test.each(["sqlserver", "postgres", "mysql", "mongodb", "redis"])(
    "%s without databaseConnectionString exits 2 and sends no add",
    async (type) => {
      const r = await run(
        sb,
        ["monitors", "add", "--type", type, "--name", `db-${type}`],
        creds(kuma.url),
      );
      expect(r.code).toBe(2);
      expect(r.stderr).toContain("databaseConnectionString");
      expect(r.stderr).toContain("--config-file");
      expect(addCalls()).toHaveLength(0);
    },
  );

  test("postgres: --config-file with an empty databaseConnectionString exits 2", async () => {
    const f = join(sb.dir, "pg-empty.json");
    writeFileSync(f, JSON.stringify({ databaseConnectionString: "" }));
    const r = await run(
      sb,
      ["monitors", "add", "--type", "postgres", "--name", "x", "--config-file", f],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("databaseConnectionString");
    expect(addCalls()).toHaveLength(0);
  });

  test("postgres: --config-file with a non-string databaseConnectionString exits 2", async () => {
    const f = join(sb.dir, "pg-num.json");
    writeFileSync(f, JSON.stringify({ databaseConnectionString: 5432 }));
    const r = await run(
      sb,
      ["monitors", "add", "--type", "postgres", "--name", "x", "--config-file", f],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("databaseConnectionString");
    expect(addCalls()).toHaveLength(0);
  });
});

describe("monitors edit", () => {
  test("applies --set over getMonitor and sends notificationIDList as an object", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "edit",
        "7",
        "--set",
        "name=Taba web",
        "--set",
        "maxretries=2",
        "--set",
        "notificationIDList=[3]",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.id).toBe(7);
    expect(sent.name).toBe("Taba web");
    expect(sent.maxretries).toBe(2);
    expect(sent.url).toBe("https://Taba.example.com");
    expect(sent.notificationIDList).toEqual({ "3": true });
    const out = r.json();
    expect(out.name).toBe("Taba web");
    expect(out.notificationIDList).toEqual([3]);
  });

  test("a value that is not JSON stays a string", async () => {
    const r = await run(
      sb,
      ["monitors", "edit", "2", "--set", "url=https://dav2.example.com/x?y=1"],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.url).toBe("https://dav2.example.com/x?y=1");
    expect(sent.notificationIDList).toEqual({ "4": true });
  });

  test.each([
    ["notificationIDList=[null]"],
    ['notificationIDList=["x"]'],
    ["notificationIDList=[-1]"],
    ["notificationIDList=[1.5]"],
    ['notificationIDList={"a":true}'],
    ['notificationIDList={"0":true}'],
  ])("a notificationIDList with a non-id entry exits 2 before connecting: %s", async (set) => {
    const r = await run(sb, ["monitors", "edit", "7", "--set", set], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("notificationIDList");
    expect(kuma.calls).toHaveLength(0);
  });

  test("--set without = exits 2", async () => {
    const r = await run(sb, ["monitors", "edit", "7", "--set", "name"], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("an unknown id exits 1", async () => {
    const r = await run(sb, ["monitors", "edit", "404", "--set", "name=x"], creds(kuma.url));
    expect(r.code).toBe(1);
  });

  test("edit --set active=false exits 2 pointing at pause/resume", async () => {
    const r = await run(sb, ["monitors", "edit", "7", "--set", "active=false"], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("active");
    expect(r.stderr).toContain("pause");
    expect(kuma.calls).toHaveLength(0);
  });

  test("edit --config-file active=false exits 2 pointing at pause/resume", async () => {
    const f = join(sb.dir, "act.json");
    writeFileSync(f, JSON.stringify({ active: false }));
    const r = await run(sb, ["monitors", "edit", "7", "--config-file", f], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("active");
    expect(r.stderr).toContain("pause");
    expect(kuma.calls).toHaveLength(0);
  });

  test("edit --set url carrying credentials exits 2 before connecting", async () => {
    const r = await run(
      sb,
      ["monitors", "edit", "7", "--set", "url=https://u:p@example.com"],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("--config-file");
    expect(kuma.calls).toHaveLength(0);
  });

  test("edit --set notificationIDList with an unknown id exits 1 before editMonitor", async () => {
    const r = await run(
      sb,
      ["monitors", "edit", "7", "--set", "notificationIDList=[99]"],
      creds(kuma.url),
    );
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("notification 99 not found");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit keeps stored notification ids a deleted notification left behind", async () => {
    kuma.state.monitors.push({
      ...http(21, "stale"),
      notificationIDList: { "77": true },
    });
    const r = await run(sb, ["monitors", "edit", "21", "--set", "name=s2"], creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.notificationIDList).toEqual({ "77": true });
  });

  test("a failure on the post-edit re-read prints the sent monitor and exits 0", async () => {
    kuma.state.fail.getMonitor = [null, "second read failed"];
    const r = await run(sb, ["monitors", "edit", "7", "--set", "name=Taba web"], creds(kuma.url));
    expect(r.code).toBe(0);
    expect(r.stderr).toContain("reading it back failed");
    expect(r.stderr).toContain("second read failed");
    // the write already happened, so the sent object is printed instead
    const out = r.json();
    expect(out.name).toBe("Taba web");
    expect(out.notificationIDList).toEqual([3, 5]);
    expect(kuma.state.monitors.find((m) => m.id === 7)!.name).toBe("Taba web");
  });

  test("the post-edit fallback output redacts a secret of any JSON type", async () => {
    kuma.state.fail.getMonitor = [null, "second read failed"];
    const f = join(sb.dir, "edit-secret.json");
    writeFileSync(f, JSON.stringify({ basic_auth_pass: 123456 }));
    const r = await run(sb, ["monitors", "edit", "7", "--config-file", f], creds(kuma.url));
    expect(r.code).toBe(0);
    expect(r.json().basic_auth_pass).toBe("***");
    expect(r.stdout).not.toContain("123456");
  });

  test("the post-edit fallback output redacts a non-string SASL secret", async () => {
    kuma.state.fail.getMonitor = [null, "second read failed"];
    const f = join(sb.dir, "edit-sasl.json");
    writeFileSync(
      f,
      JSON.stringify({
        kafkaProducerSaslOptions: { mechanism: "aws", awsSecretAccessKey: 987654 },
      }),
    );
    const r = await run(sb, ["monitors", "edit", "7", "--config-file", f], creds(kuma.url));
    expect(r.code).toBe(0);
    expect(r.json().kafkaProducerSaslOptions.awsSecretAccessKey).toBe("***");
    expect(r.stdout).not.toContain("987654");
  });

  test.each([
    [{ ok: true }],
    [{ ok: true, monitor: 42 }],
    [{ ok: true, monitor: null }],
    [{ ok: true, monitor: [] }],
  ])("a malformed post-edit getMonitor response still exits 70: %p", async (shape) => {
    kuma.state.getMonitorResult = [null, shape];
    const r = await run(sb, ["monitors", "edit", "7", "--set", "name=Taba web"], creds(kuma.url));
    expect(r.code).toBe(70);
    expect(r.stderr).toContain("unexpected getMonitor response");
    expect(kuma.calls.filter((c) => c.event === "editMonitor")).toHaveLength(1);
  });

  test("a malformed pre-edit getMonitor response exits 70 before editMonitor", async () => {
    kuma.state.getMonitorResult = { ok: true, monitor: "nope" };
    const r = await run(sb, ["monitors", "edit", "7", "--set", "name=Taba web"], creds(kuma.url));
    expect(r.code).toBe(70);
    expect(r.stderr).toContain("unexpected getMonitor response");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test.each([["parent=7"], ['parent="7"']])(
    "making a monitor its own parent is refused before connecting: %s",
    async (set) => {
      const r = await run(sb, ["monitors", "edit", "7", "--set", set], creds(kuma.url));
      expect(r.code).toBe(2);
      expect(r.stderr).toContain("parent");
      expect(kuma.calls).toHaveLength(0);
    },
  );

  test("--set parent naming a group is sent", async () => {
    kuma.state.monitors.push(group(20, "g20"));
    const r = await run(sb, ["monitors", "edit", "7", "--set", "parent=20"], creds(kuma.url));
    expect(r.code).toBe(0);
    expect((kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as any).parent).toBe(20);
  });

  test("--set id is refused before connecting", async () => {
    const r = await run(sb, ["monitors", "edit", "7", "--set", "id=2"], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("id");
    expect(kuma.calls).toHaveLength(0);
  });

  test("redacts secrets in the printed monitor", async () => {
    kuma.state.monitors.find((m) => m.id === 7)!.basic_auth_pass = "fixture-hidden-e1";
    const r = await run(sb, ["monitors", "edit", "7", "--set", "maxretries=1"], creds(kuma.url));
    expect(r.code).toBe(0);
    expect(r.stdout).not.toContain("fixture-hidden-e1");
    expect(r.json().basic_auth_pass).toBe("***");
  });

  test("--config-file merges into the monitor below --set", async () => {
    const f = join(sb.dir, "edit.json");
    writeFileSync(f, JSON.stringify({ maxretries: 5, name: "from-file" }));
    const r = await run(
      sb,
      ["monitors", "edit", "7", "--config-file", f, "--set", "maxretries=2"],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.maxretries).toBe(2);
    expect(sent.name).toBe("from-file");
    expect(r.json().name).toBe("from-file");
  });

  test("--parent cannot be combined with --set and --config-file parent", async () => {
    kuma.state.monitors.push(group(20, "g20"), group(21, "g21"), group(22, "g22"));
    const f = join(sb.dir, "edit-parent.json");
    writeFileSync(f, JSON.stringify({ parent: 20 }));
    const r = await run(
      sb,
      ["monitors", "edit", "7", "--config-file", f, "--set", "parent=21", "--parent", "22"],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("not both");
    expect(kuma.calls).toHaveLength(0);
  });

  test("edit --parent with --set parent exits 2 before connecting", async () => {
    const r = await run(
      sb,
      ["monitors", "edit", "7", "--parent", "20", "--set", "parent=21"],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("not both");
    expect(kuma.calls).toHaveLength(0);
  });

  test("edit --parent with --config-file parent exits 2 before connecting", async () => {
    const f = join(sb.dir, "edit-parent-cfg.json");
    writeFileSync(f, JSON.stringify({ parent: 20 }));
    const r = await run(
      sb,
      ["monitors", "edit", "7", "--parent", "20", "--config-file", f],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("not both");
    expect(kuma.calls).toHaveLength(0);
  });

  test("--set parent wins over --config-file parent", async () => {
    kuma.state.monitors.push(group(20, "g20"), group(21, "g21"));
    const f = join(sb.dir, "edit-parent2.json");
    writeFileSync(f, JSON.stringify({ parent: 20 }));
    const r = await run(
      sb,
      ["monitors", "edit", "7", "--config-file", f, "--set", "parent=21"],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.parent).toBe(21);
  });

  test("--config-file parent must name an existing group", async () => {
    const f = join(sb.dir, "edit-parent3.json");
    writeFileSync(f, JSON.stringify({ parent: 7 }));
    const r = await run(sb, ["monitors", "edit", "2", "--config-file", f], creds(kuma.url));
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("monitor 7 is not a group");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit --parent sets an existing group as parent", async () => {
    kuma.state.monitors.push(group(20, "g20"));
    const r = await run(sb, ["monitors", "edit", "7", "--parent", "20"], creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.parent).toBe(20);
    expect(r.json().parent).toBe(20);
  });

  test("edit --parent rejects a monitor that is not a group", async () => {
    const r = await run(sb, ["monitors", "edit", "7", "--parent", "2"], creds(kuma.url));
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("monitor 2 is not a group");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit --parent rejects an unknown monitor id", async () => {
    const r = await run(sb, ["monitors", "edit", "7", "--parent", "404"], creds(kuma.url));
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("monitor 404 not found");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit --parent none clears the parent", async () => {
    kuma.state.monitors.find((m) => m.id === 7)!.parent = 20;
    const r = await run(sb, ["monitors", "edit", "7", "--parent", "none"], creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.parent).toBeNull();
    expect(r.json().parent).toBeNull();
  });

  test("edit --parent to itself exits 2 before connecting", async () => {
    const r = await run(sb, ["monitors", "edit", "7", "--parent", "7"], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("parent");
    expect(kuma.calls).toHaveLength(0);
  });

  test("edit --config-file parent to itself exits 2 before connecting", async () => {
    const f = join(sb.dir, "edit-self.json");
    writeFileSync(f, JSON.stringify({ parent: 7 }));
    const r = await run(sb, ["monitors", "edit", "7", "--config-file", f], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("parent");
    expect(kuma.calls).toHaveLength(0);
  });

  test("edit --set with a secret field exits 2 and points to --config-file", async () => {
    const r = await run(
      sb,
      ["monitors", "edit", "7", "--set", "basic_auth_pass=x"],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("--config-file");
    expect(kuma.calls).toHaveLength(0);
  });

  test("edit --set with a key that is not a monitor field exits 2 before connecting", async () => {
    const r = await run(sb, ["monitors", "edit", "7", "--set", "bogus=1"], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("bogus");
    expect(kuma.calls).toHaveLength(0);
  });

  test("edit --config-file with a key that is not a monitor field exits 2 before connecting", async () => {
    const f = join(sb.dir, "edit-bad.json");
    writeFileSync(f, JSON.stringify({ bogus: 1 }));
    const r = await run(sb, ["monitors", "edit", "7", "--config-file", f], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("bogus");
    expect(kuma.calls).toHaveLength(0);
  });

  test("edit --config-file cannot set id", async () => {
    const f = join(sb.dir, "edit-id.json");
    writeFileSync(f, JSON.stringify({ id: 9 }));
    const r = await run(sb, ["monitors", "edit", "7", "--config-file", f], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("id");
    expect(kuma.calls).toHaveLength(0);
  });

  test("edit without --set, --config-file or --parent exits 2 before connecting", async () => {
    const r = await run(sb, ["monitors", "edit", "7"], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(kuma.calls).toHaveLength(0);
  });

  test("edit --config-file accepts a secret field and the output stays redacted", async () => {
    const f = join(sb.dir, "edit-sec.json");
    writeFileSync(f, JSON.stringify({ basic_auth_pass: "cfg-secret-value" }));
    const r = await run(sb, ["monitors", "edit", "7", "--config-file", f], creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.basic_auth_pass).toBe("cfg-secret-value");
    expect(r.stdout).not.toContain("cfg-secret-value");
    expect(r.json().basic_auth_pass).toBe("***");
  });

  test("edit --set parent must name a group too", async () => {
    const r = await run(sb, ["monitors", "edit", "7", "--set", "parent=2"], creds(kuma.url));
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("monitor 2 is not a group");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit parent checks run on the final merged hatch value", async () => {
    kuma.state.monitors.push(group(20, "g20"));
    const f = join(sb.dir, "edit-parent-final.json");
    writeFileSync(f, JSON.stringify({ parent: 2 }));
    const r = await run(
      sb,
      ["monitors", "edit", "7", "--config-file", f, "--set", "parent=20"],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.parent).toBe(20);
  });

  test("edit parent group-check applies to the winning hatch value", async () => {
    kuma.state.monitors.push(group(20, "g20"));
    const f = join(sb.dir, "edit-parent-lose.json");
    writeFileSync(f, JSON.stringify({ parent: 20 }));
    const r = await run(
      sb,
      ["monitors", "edit", "7", "--config-file", f, "--set", "parent=2"],
      creds(kuma.url),
    );
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("monitor 2 is not a group");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit --set parent beats --config-file parent for the self-parent check", async () => {
    kuma.state.monitors.push(group(20, "g20"));
    const f = join(sb.dir, "edit-self2.json");
    writeFileSync(f, JSON.stringify({ parent: 20 }));
    const r = await run(
      sb,
      ["monitors", "edit", "7", "--config-file", f, "--set", "parent=7"],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("parent");
    expect(kuma.calls).toHaveLength(0);
  });

  test("edit --set parent as a numeric string is sent as a number", async () => {
    kuma.state.monitors.push(group(20, "g20"));
    const r = await run(sb, ["monitors", "edit", "7", "--set", 'parent="20"'], creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.parent).toBe(20);
  });

  test("edit --set parent empty string exits 2 before connecting", async () => {
    const r = await run(sb, ["monitors", "edit", "7", "--set", 'parent=""'], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("parent");
    expect(kuma.calls).toHaveLength(0);
  });

  test("edit --config-file parent as an empty string names the empty-string error", async () => {
    const f = join(sb.dir, "edit-parent-empty.json");
    writeFileSync(f, JSON.stringify({ parent: "" }));
    const r = await run(sb, ["monitors", "edit", "7", "--config-file", f], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("parent must not be an empty string");
    expect(kuma.calls).toHaveLength(0);
  });

  test("edit --set parent=null clears the parent", async () => {
    kuma.state.monitors.find((m) => m.id === 7)!.parent = 20;
    const r = await run(sb, ["monitors", "edit", "7", "--set", "parent=null"], creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.parent).toBeNull();
  });

  test("edit --set interval=abc exits 2 before connecting", async () => {
    const r = await run(sb, ["monitors", "edit", "7", "--set", "interval=abc"], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("interval");
    expect(kuma.calls).toHaveLength(0);
  });

  test.each([
    ["basic_auth_pass=x"],
    ["oauth_client_secret=x"],
    ["tlsKey=x"],
    ["headers=x"],
    ["body=x"],
    ["grpcBody=x"],
    ["grpcMetadata=x"],
    ["mqttPassword=x"],
    ["radiusPassword=x"],
    ["radiusSecret=x"],
    ["databaseConnectionString=x"],
    ["kafkaProducerSaslOptions={}"],
  ])("edit --set %s would put a secret in argv and exits 2", async (set) => {
    const r = await run(sb, ["monitors", "edit", "7", "--set", set], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain(set.split("=")[0]!);
    expect(r.stderr).toContain("--config-file");
    expect(kuma.calls).toHaveLength(0);
  });

  // Same refusal as add: the Kuma 2.x secret fields are monitor fields on
  // 2.x, so --set points at --config-file
  test.each([
    "bearer_token",
    "gamedigToken",
    "rabbitmqPassword",
    "sshPassword",
    "sshPrivateKey",
    "sshPassphrase",
  ])("edit --set %s=... exits 2 for the Kuma 2.x secret fields", async (key) => {
    const r = await run(sb, ["monitors", "edit", "7", "--set", `${key}=x`], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("--config-file");
    expect(kuma.calls).toHaveLength(0);
  });

  test("edit --config-file with a bad notificationIDList exits 2 before connecting", async () => {
    const f = join(sb.dir, "edit-nid.json");
    writeFileSync(f, JSON.stringify({ notificationIDList: [0] }));
    const r = await run(sb, ["monitors", "edit", "7", "--config-file", f], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("notificationIDList");
    expect(kuma.calls).toHaveLength(0);
  });

  test("edit --config-file parent as a numeric string is sent as a number", async () => {
    kuma.state.monitors.push(group(21, "g21"));
    const f = join(sb.dir, "edit-parent.json");
    writeFileSync(f, JSON.stringify({ parent: "21" }));
    const r = await run(sb, ["monitors", "edit", "7", "--config-file", f], creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.parent).toBe(21);
  });

  test("edit --config-file values get the same validation", async () => {
    const f = join(sb.dir, "edit-badval.json");
    writeFileSync(f, JSON.stringify({ interval: "abc" }));
    const r = await run(sb, ["monitors", "edit", "7", "--config-file", f], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("interval must");
    expect(kuma.calls).toHaveLength(0);
  });

  test("edit --set timeout=0 exits 2 after connecting: Kuma 1.23 turns it into interval × 800 seconds", async () => {
    const r = await run(sb, ["monitors", "edit", "7", "--set", "timeout=0"], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("Kuma 1.23 turns 0 into interval × 800 seconds");
    expect(kuma.calls.map((c) => c.event)).toContain("login");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit --config-file timeout=0 exits 2 with the same reason", async () => {
    const f = join(sb.dir, "edit-t0.json");
    writeFileSync(f, JSON.stringify({ timeout: 0 }));
    const r = await run(sb, ["monitors", "edit", "7", "--config-file", f], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("Kuma 1.23 turns 0 into interval × 800 seconds");
    expect(kuma.calls.map((c) => c.event)).toContain("login");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit --set docker_host is checked against dockerHostList", async () => {
    kuma.state.dockerHosts = [{ id: 2 }];
    const r = await run(sb, ["monitors", "edit", "7", "--set", "docker_host=9"], creds(kuma.url));
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("docker host 9 not found");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit --set docker_host in the list is sent", async () => {
    kuma.state.dockerHosts = [{ id: 2 }];
    const r = await run(sb, ["monitors", "edit", "7", "--set", "docker_host=2"], creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.docker_host).toBe(2);
  });

  test.each([['pushToken=""'], ["pushToken=null"]])(
    "edit on a push monitor with %s exits 2",
    async (set) => {
      kuma.state.monitors.find((m) => m.id === 9)!.pushToken = "tok-9";
      const r = await run(sb, ["monitors", "edit", "9", "--set", set], creds(kuma.url));
      expect(r.code).toBe(2);
      expect(r.stderr).toContain("pushToken");
      expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
    },
  );

  test("edit derives timeout from the final interval like add", async () => {
    const m7 = kuma.state.monitors.find((m) => m.id === 7)!;
    m7.retryInterval = 90;
    m7.timeout = 48;
    const r = await run(sb, ["monitors", "edit", "7", "--set", "interval=30"], creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.interval).toBe(30);
    expect(sent.retryInterval).toBe(90);
    expect(sent.timeout).toBe(24);
  });

  test("edit --set interval moves retryInterval along while the stored values were equal", async () => {
    const r = await run(sb, ["monitors", "edit", "7", "--set", "interval=30"], creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.interval).toBe(30);
    expect(sent.retryInterval).toBe(30);
  });

  test("edit --set interval leaves a retryInterval set in the same edit alone", async () => {
    const r = await run(
      sb,
      ["monitors", "edit", "7", "--set", "interval=30", "--set", "retryInterval=25"],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.interval).toBe(30);
    expect(sent.retryInterval).toBe(25);
  });

  test("edit --set type=group normalizes a stored timeout of 0", async () => {
    kuma.state.monitors.find((m) => m.id === 7)!.timeout = 0;
    const r = await run(sb, ["monitors", "edit", "7", "--set", "type=group"], creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.type).toBe("group");
    expect(sent.timeout).toBe(48);
  });

  test("edit --set type keeps a positive stored timeout", async () => {
    kuma.state.monitors.find((m) => m.id === 7)!.timeout = 30;
    const r = await run(sb, ["monitors", "edit", "7", "--set", "type=group"], creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.type).toBe("group");
    expect(sent.timeout).toBe(30);
  });

  test("edit --set type=group sends httpBodyEncoding null like the UI submit", async () => {
    kuma.state.monitors.find((m) => m.id === 7)!.httpBodyEncoding = "json";
    const r = await run(sb, ["monitors", "edit", "7", "--set", "type=group"], creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.type).toBe("group");
    expect(sent.httpBodyEncoding).toBeNull();
  });

  test("edit --config-file retryInterval wins over the interval follow", async () => {
    const f = join(sb.dir, "edit-ri.json");
    writeFileSync(f, JSON.stringify({ retryInterval: 25 }));
    const r = await run(
      sb,
      ["monitors", "edit", "7", "--set", "interval=30", "--config-file", f],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.interval).toBe(30);
    expect(sent.retryInterval).toBe(25);
  });

  test("edit a docker monitor: --config-file docker_host null exits 2", async () => {
    kuma.state.dockerHosts = [{ id: 2 }];
    kuma.state.monitors.push({
      id: 30,
      name: "dkr",
      type: "docker",
      active: true,
      docker_container: "c",
      docker_host: 2,
      interval: 60,
      parent: null,
      notificationIDList: {},
    });
    const f = join(sb.dir, "edit-dh.json");
    writeFileSync(f, JSON.stringify({ docker_host: null }));
    const r = await run(sb, ["monitors", "edit", "30", "--config-file", f], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("docker_host");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit --set interval=0.1 exits 2 naming interval", async () => {
    const r = await run(sb, ["monitors", "edit", "7", "--set", "interval=0.1"], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("interval");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit --set type=dns on a monitor without hostname exits 2", async () => {
    const r = await run(sb, ["monitors", "edit", "7", "--set", "type=dns"], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("hostname");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit --set type=port on a monitor without a stored port exits 2", async () => {
    const r = await run(
      sb,
      ["monitors", "edit", "7", "--set", "type=port", "--set", "hostname=h"],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("port must be a port number");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit --set type=nonsense exits 2 before connecting", async () => {
    const r = await run(sb, ["monitors", "edit", "7", "--set", "type=nonsense"], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("type must be one of");
    expect(kuma.calls).toHaveLength(0);
  });

  test("edit --set type=mqtt with the required fields is sent", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "edit",
        "7",
        "--set",
        "type=mqtt",
        "--set",
        "hostname=mqtt.example.com",
        "--set",
        "port=1883",
        "--set",
        "mqttTopic=sensors/#",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.type).toBe("mqtt");
    expect(sent.hostname).toBe("mqtt.example.com");
    expect(sent.port).toBe(1883);
    expect(sent.mqttTopic).toBe("sensors/#");
  });

  test("edit --set type=postgres without a connection string exits 2", async () => {
    const r = await run(sb, ["monitors", "edit", "7", "--set", "type=postgres"], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("databaseConnectionString");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit --set type=postgres with databaseConnectionString via --config-file is sent", async () => {
    const f = join(sb.dir, "edit-pg.json");
    writeFileSync(f, JSON.stringify({ databaseConnectionString: "postgres://u:p@db/x" }));
    const r = await run(
      sb,
      ["monitors", "edit", "7", "--set", "type=postgres", "--config-file", f],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.type).toBe("postgres");
    expect(sent.databaseConnectionString).toBe("postgres://u:p@db/x");
  });

  test("edit postgres with --config-file clearing databaseConnectionString exits 2", async () => {
    kuma.state.monitors.push({
      ...http(61, "pg"),
      type: "postgres",
      url: null,
      databaseConnectionString: "postgres://u:p@db/x",
      databaseQuery: null,
    });
    const f = join(sb.dir, "edit-pg-empty.json");
    writeFileSync(f, JSON.stringify({ databaseConnectionString: "" }));
    const r = await run(sb, ["monitors", "edit", "61", "--config-file", f], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("databaseConnectionString");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit --set type=mqtt without the required fields exits 2", async () => {
    const r = await run(sb, ["monitors", "edit", "7", "--set", "type=mqtt"], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("hostname");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit --set type=grpc-keyword without the required fields exits 2", async () => {
    const r = await run(
      sb,
      ["monitors", "edit", "7", "--set", "type=grpc-keyword"],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("keyword");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit --set type=grpc-keyword with every required field is sent", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "edit",
        "7",
        "--set",
        "type=grpc-keyword",
        "--set",
        "grpcUrl=grpc.example.com:443",
        "--set",
        "keyword=SERVING",
        "--set",
        "grpcServiceName=Health",
        "--set",
        "grpcMethod=check",
        "--set",
        'grpcProtobuf="syntax = \\"proto3\\";"',
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.type).toBe("grpc-keyword");
    expect(sent.grpcUrl).toBe("grpc.example.com:443");
    expect(sent.keyword).toBe("SERVING");
    expect(sent.grpcServiceName).toBe("Health");
    expect(sent.grpcMethod).toBe("check");
    expect(sent.grpcProtobuf).toBe('syntax = "proto3";');
  });

  test("edit --set type=grpc-keyword without grpcProtobuf exits 2", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "edit",
        "7",
        "--set",
        "type=grpc-keyword",
        "--set",
        "grpcUrl=grpc.example.com:443",
        "--set",
        "keyword=SERVING",
        "--set",
        "grpcServiceName=Health",
        "--set",
        "grpcMethod=check",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("grpcProtobuf");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit --set type=grpc-keyword defaults a stored null grpcBody to {}", async () => {
    kuma.state.monitors.find((m) => m.id === 7)!.grpcBody = null;
    const r = await run(
      sb,
      [
        "monitors",
        "edit",
        "7",
        "--set",
        "type=grpc-keyword",
        "--set",
        "grpcUrl=h:1",
        "--set",
        "keyword=k",
        "--set",
        "grpcServiceName=S",
        "--set",
        "grpcMethod=m",
        "--set",
        'grpcProtobuf="proto"',
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.type).toBe("grpc-keyword");
    expect(sent.grpcBody).toBe("{}");
  });

  test('edit --set type=grpc-keyword with --config-file grpcBody="" exits 2', async () => {
    const f = join(sb.dir, "grpc-empty.json");
    writeFileSync(f, JSON.stringify({ grpcBody: "" }));
    const r = await run(
      sb,
      [
        "monitors",
        "edit",
        "7",
        "--set",
        "type=grpc-keyword",
        "--set",
        "grpcUrl=h:1",
        "--set",
        "keyword=k",
        "--set",
        "grpcServiceName=S",
        "--set",
        "grpcMethod=m",
        "--set",
        'grpcProtobuf="proto"',
        "--config-file",
        f,
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("grpcBody");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit --set type=grpc-keyword defaults a stored empty grpcBody to {}", async () => {
    kuma.state.monitors.find((m) => m.id === 7)!.grpcBody = "";
    const r = await run(
      sb,
      [
        "monitors",
        "edit",
        "7",
        "--set",
        "type=grpc-keyword",
        "--set",
        "grpcUrl=h:1",
        "--set",
        "keyword=k",
        "--set",
        "grpcServiceName=S",
        "--set",
        "grpcMethod=m",
        "--set",
        'grpcProtobuf="proto"',
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.type).toBe("grpc-keyword");
    expect(sent.grpcBody).toBe("{}");
  });

  test("edit --set type=real-browser without url exits 2", async () => {
    const r = await run(
      sb,
      ["monitors", "edit", "9", "--set", "type=real-browser"],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("url must be a non-empty string");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit --set type=real-browser with url is sent", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "edit",
        "9",
        "--set",
        "type=real-browser",
        "--set",
        "url=https://rb.example.com",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.type).toBe("real-browser");
    expect(sent.url).toBe("https://rb.example.com");
  });

  test("edit --set type=kafka-producer without the required fields exits 2", async () => {
    const r = await run(
      sb,
      ["monitors", "edit", "7", "--set", "type=kafka-producer"],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("kafkaProducerTopic");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit --set type=kafka-producer with every required field is sent", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "edit",
        "7",
        "--set",
        "type=kafka-producer",
        "--set",
        "kafkaProducerTopic=t",
        "--set",
        "kafkaProducerMessage=m",
        "--set",
        'kafkaProducerBrokers=["h:1"]',
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.type).toBe("kafka-producer");
    expect(sent.kafkaProducerTopic).toBe("t");
    expect(sent.kafkaProducerMessage).toBe("m");
    expect(sent.kafkaProducerBrokers).toEqual(["h:1"]);
  });

  test("edit --set type=kafka-producer with a stored malformed broker exits 2", async () => {
    kuma.state.monitors.find((m) => m.id === 7)!.kafkaProducerBrokers = ["bad-broker"];
    const r = await run(
      sb,
      [
        "monitors",
        "edit",
        "7",
        "--set",
        "type=kafka-producer",
        "--set",
        "kafkaProducerTopic=t",
        "--set",
        "kafkaProducerMessage=m",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("kafkaProducerBrokers");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit --set type=kafka-producer over stored null brokers exits 2", async () => {
    kuma.state.monitors.find((m) => m.id === 7)!.kafkaProducerBrokers = null;
    const r = await run(
      sb,
      [
        "monitors",
        "edit",
        "7",
        "--set",
        "type=kafka-producer",
        "--set",
        "kafkaProducerTopic=t",
        "--set",
        "kafkaProducerMessage=m",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("kafkaProducerBrokers");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  const kafkaEditArgs = () => [
    "monitors",
    "edit",
    "7",
    "--set",
    "type=kafka-producer",
    "--set",
    "kafkaProducerTopic=t",
    "--set",
    "kafkaProducerMessage=m",
    "--set",
    'kafkaProducerBrokers=["h:1"]',
  ];

  test("edit --set type=kafka-producer fills absent SASL options like add does", async () => {
    // a non-kafka monitor never carried SASL options; sent absent, the
    // server's JSON.stringify writes NULL and the kafka check's
    // JSON.parse(...).mechanism throws on every beat
    const r = await run(sb, kafkaEditArgs(), creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.kafkaProducerSaslOptions).toEqual({ mechanism: "None" });
    expect(r.json().kafkaProducerSaslOptions).toEqual({ mechanism: "None" });
  });

  test("edit --set type=kafka-producer heals a stored null kafkaProducerSaslOptions", async () => {
    // a real server emits null, not a missing key, for the NULL column
    kuma.state.monitors.find((m) => m.id === 7)!.kafkaProducerSaslOptions = null;
    const r = await run(sb, kafkaEditArgs(), creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.kafkaProducerSaslOptions).toEqual({ mechanism: "None" });
  });

  test("edit --set type=kafka-producer keeps a stored SASL config", async () => {
    // a kafka -> other -> kafka round trip leaves the options object on the
    // row; resetting it to "None" would silently drop the SASL credentials
    kuma.state.monitors.find((m) => m.id === 7)!.kafkaProducerSaslOptions = {
      mechanism: "plain",
      username: "u",
      password: "p",
    };
    const r = await run(sb, kafkaEditArgs(), creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.kafkaProducerSaslOptions).toEqual({
      mechanism: "plain",
      username: "u",
      password: "p",
    });
  });

  test("edit on a kafka-producer monitor heals a stored null kafkaProducerSaslOptions", async () => {
    Object.assign(
      kuma.state.monitors.find((m) => m.id === 7)!,
      {
        type: "kafka-producer",
        kafkaProducerTopic: "t",
        kafkaProducerMessage: "m",
        kafkaProducerBrokers: ["h:1"],
        kafkaProducerSaslOptions: null,
      },
    );
    const r = await run(sb, ["monitors", "edit", "7", "--set", "description=x"], creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.kafkaProducerSaslOptions).toEqual({ mechanism: "None" });
  });

  test("edit --set type=radius without the required fields exits 2", async () => {
    const r = await run(sb, ["monitors", "edit", "7", "--set", "type=radius"], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("hostname");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit --set type=radius without the secrets exits 2", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "edit",
        "7",
        "--set",
        "type=radius",
        "--set",
        "hostname=h",
        "--set",
        "port=1812",
        "--set",
        "radiusUsername=u",
        "--set",
        "radiusCalledStationId=c",
        "--set",
        "radiusCallingStationId=d",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("radiusPassword");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit --set type=radius with secrets via --config-file is sent", async () => {
    const f = join(sb.dir, "radius-secrets.json");
    writeFileSync(f, JSON.stringify({ radiusPassword: "pw", radiusSecret: "sec" }));
    const r = await run(
      sb,
      [
        "monitors",
        "edit",
        "7",
        "--set",
        "type=radius",
        "--set",
        "hostname=h",
        "--set",
        "port=1812",
        "--set",
        "radiusUsername=u",
        "--set",
        "radiusCalledStationId=c",
        "--set",
        "radiusCallingStationId=d",
        "--config-file",
        f,
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.type).toBe("radius");
    expect(sent.hostname).toBe("h");
    expect(sent.port).toBe(1812);
    expect(sent.radiusUsername).toBe("u");
    expect(sent.radiusPassword).toBe("pw");
    expect(sent.radiusSecret).toBe("sec");
  });

  test("edit --set type=radius over stored port 0 exits 2", async () => {
    kuma.state.monitors.find((m) => m.id === 7)!.port = 0;
    const f = join(sb.dir, "radius-edit.json");
    writeFileSync(
      f,
      JSON.stringify({
        hostname: "h",
        radiusUsername: "u",
        radiusCalledStationId: "c",
        radiusCallingStationId: "d",
        radiusPassword: "pw",
        radiusSecret: "sec",
      }),
    );
    const r = await run(
      sb,
      ["monitors", "edit", "7", "--set", "type=radius", "--config-file", f],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("port must be a port number");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit --set type=mqtt over stored null port exits 2", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "edit",
        "7",
        "--set",
        "type=mqtt",
        "--set",
        "hostname=h",
        "--set",
        "mqttTopic=t",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("port must be a port number");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit name-only keeps a stored timeout of 0", async () => {
    kuma.state.monitors.find((m) => m.id === 7)!.timeout = 0;
    const r = await run(sb, ["monitors", "edit", "7", "--set", "name=x2"], creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.timeout).toBe(0);
  });

  test("edit name-only keeps docker_host null on a docker monitor", async () => {
    kuma.state.monitors.push({
      id: 30,
      name: "dkr",
      type: "docker",
      active: true,
      docker_container: "c",
      docker_host: null,
      interval: 60,
      parent: null,
      notificationIDList: {},
    });
    const r = await run(sb, ["monitors", "edit", "30", "--set", "name=x2"], creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.docker_host).toBeNull();
  });

  test("edit name-only keeps stored proxyId 0 and port 0", async () => {
    const m7 = kuma.state.monitors.find((m) => m.id === 7)!;
    m7.proxyId = 0;
    m7.port = 0;
    const r = await run(sb, ["monitors", "edit", "7", "--set", "name=x2"], creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.proxyId).toBe(0);
    expect(sent.port).toBe(0);
  });

  test("edit --set dns_resolve_server empty on a dns monitor exits 2", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "edit",
        "7",
        "--set",
        "type=dns",
        "--set",
        "hostname=h",
        "--set",
        'dns_resolve_server=""',
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("dns_resolve_server must be a non-empty string");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit --set dns_resolve_server empty on a non-dns monitor is sent", async () => {
    const r = await run(
      sb,
      ["monitors", "edit", "7", "--set", 'dns_resolve_server=""'],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.dns_resolve_server).toBe("");
  });

  test("edit name-only on a port monitor keeps a stored port of 0", async () => {
    kuma.state.monitors.push({ ...http(31, "pt"), type: "port", hostname: "h", port: 0 });
    const r = await run(sb, ["monitors", "edit", "31", "--set", "name=x2"], creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.port).toBe(0);
  });

  test("edit name-only on a steam monitor keeps a stored port of 0", async () => {
    kuma.state.monitors.push({ ...http(32, "stm"), type: "steam", hostname: "h", port: 0 });
    const r = await run(sb, ["monitors", "edit", "32", "--set", "name=x2"], creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.port).toBe(0);
  });

  test("edit name-only on a ping monitor keeps a stored empty hostname", async () => {
    kuma.state.monitors.push({ ...http(33, "png"), type: "ping", hostname: "" });
    const r = await run(sb, ["monitors", "edit", "33", "--set", "name=x2"], creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.hostname).toBe("");
  });

  test("edit name-only on a push monitor keeps a stored null pushToken", async () => {
    kuma.state.monitors.find((m) => m.id === 9)!.pushToken = null;
    const r = await run(sb, ["monitors", "edit", "9", "--set", "name=x2"], creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.pushToken).toBeNull();
  });

  test("edit name-only keeps a stored parent that is no longer a group", async () => {
    kuma.state.monitors.push({ ...http(34, "pp"), parent: 2 });
    const r = await run(sb, ["monitors", "edit", "34", "--set", "name=x2"], creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.parent).toBe(2);
  });

  test("edit name-only on a postgres monitor keeps a stored null databaseConnectionString", async () => {
    kuma.state.monitors.push({
      ...http(60, "pgnull"),
      type: "postgres",
      url: null,
      databaseConnectionString: null,
      databaseQuery: null,
    });
    const r = await run(sb, ["monitors", "edit", "60", "--set", "name=pg2"], creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.type).toBe("postgres");
    expect(sent.databaseConnectionString).toBeNull();
  });

  test("edit --set proxyId naming an unknown proxy exits 1", async () => {
    const r = await run(sb, ["monitors", "edit", "7", "--set", "proxyId=999"], creds(kuma.url));
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("proxy 999 not found");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit --set type=dns on a monitor with stored dns_resolve_server null exits 2", async () => {
    kuma.state.monitors.push({
      ...http(40, "dnsw"),
      hostname: "h",
      dns_resolve_server: null,
    });
    const r = await run(sb, ["monitors", "edit", "40", "--set", "type=dns"], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("dns_resolve_server");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit --set type=docker without a docker_host exits 2", async () => {
    const r = await run(
      sb,
      ["monitors", "edit", "7", "--set", "type=docker", "--set", "docker_container=c"],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("docker_host");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit --set type=http on a dns monitor with null resolver passes", async () => {
    kuma.state.monitors.push({
      ...http(42, "dnstohttp"),
      type: "dns",
      hostname: "h",
      url: null,
      dns_resolve_server: null,
    });
    const r = await run(
      sb,
      ["monitors", "edit", "42", "--set", "type=http", "--set", "url=https://x.example.com"],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.type).toBe("http");
  });

  test("edit --config-file with a numeric type exits 2 before connecting", async () => {
    const f = join(sb.dir, "edit-type.json");
    writeFileSync(f, JSON.stringify({ type: 5 }));
    const r = await run(sb, ["monitors", "edit", "7", "--config-file", f], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("type must be one of");
    expect(kuma.calls).toHaveLength(0);
  });

  test("edit --set timeout=100 on interval 60 sends the capped 48", async () => {
    const r = await run(sb, ["monitors", "edit", "7", "--set", "timeout=100"], creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.timeout).toBe(48);
    expect(sent.retryInterval).toBe(60);
  });

  test("edit --config-file accepts a number JSON writes in exponent form", async () => {
    const f = join(sb.dir, "edit-exp.json");
    writeFileSync(f, JSON.stringify({ timeout: 1e-7 }));
    const r = await run(sb, ["monitors", "edit", "7", "--config-file", f], creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.timeout).toBe(1e-7);
  });

  test("edit --config-file refuses a number too small to write out, not sending 0", async () => {
    const f = join(sb.dir, "edit-tiny.json");
    writeFileSync(f, JSON.stringify({ timeout: 1e-101 }));
    const r = await run(sb, ["monitors", "edit", "7", "--config-file", f], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("timeout has more than 100 decimal places");
    expect(kuma.calls.filter((c) => c.event === "editMonitor")).toHaveLength(0);
  });

  test("edit --config-file interval re-derives the timing", async () => {
    const f = join(sb.dir, "edit-int.json");
    writeFileSync(f, JSON.stringify({ interval: 30 }));
    const r = await run(sb, ["monitors", "edit", "7", "--config-file", f], creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.interval).toBe(30);
    expect(sent.timeout).toBe(24);
  });

  test("edit --config-file timeout=100 is capped at 80% of the interval", async () => {
    const f = join(sb.dir, "edit-t100.json");
    writeFileSync(f, JSON.stringify({ timeout: 100 }));
    const r = await run(sb, ["monitors", "edit", "7", "--config-file", f], creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.timeout).toBe(48);
  });

  test("edit --set interval=19 exits 2 after connecting on a 1.x server", async () => {
    const r = await run(sb, ["monitors", "edit", "7", "--set", "interval=19"], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("interval must be between 20 and 2073600");
    expect(kuma.calls.map((c) => c.event)).toContain("login");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });
});

describe("monitors pause / resume", () => {
  test("pause prints active false", async () => {
    const r = await run(sb, ["monitors", "pause", "7"], creds(kuma.url));
    expect(r.code).toBe(0);
    expect(r.json()).toEqual({ id: 7, active: false });
    expect(kuma.state.monitors.find((m) => m.id === 7)!.active).toBe(false);
  });

  test("resume prints active true", async () => {
    const r = await run(sb, ["monitors", "resume", "9"], creds(kuma.url));
    expect(r.code).toBe(0);
    expect(r.json()).toEqual({ id: 9, active: true });
    expect(kuma.state.monitors.find((m) => m.id === 9)!.active).toBe(true);
    expect(kuma.calls.map((c) => c.event)).toContain("resumeMonitor");
    expect(kuma.calls.map((c) => c.event)).not.toContain("pauseMonitor");
  });

  test("an unknown id exits 1", async () => {
    const r = await run(sb, ["monitors", "pause", "404"], creds(kuma.url));
    expect(r.code).toBe(1);
  });
});

describe("monitors delete", () => {
  test("deletes the monitor and prints { id, deleted: true }", async () => {
    const r = await run(sb, ["monitors", "delete", "7", "--yes"], creds(kuma.url));
    expect(r.code).toBe(0);
    expect(r.json()).toEqual({ id: 7, deleted: true });
    expect(kuma.state.monitors.map((m) => m.id)).toEqual([2, 9]);
    expect(kuma.calls.find((c) => c.event === "deleteMonitor")!.args).toEqual([7]);
  });

  test("without --yes exits 2 before connecting", async () => {
    const r = await run(sb, ["monitors", "delete", "7"], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("would delete monitor 7");
    expect(r.stderr).toContain("--yes");
    expect(kuma.calls).toHaveLength(0);
  });

  test("an unknown monitor name exits 2 without sending deleteMonitor", async () => {
    const r = await run(sb, ["monitors", "delete", "abc", "--yes"], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('no monitor named "abc"');
    expect(kuma.calls.find((c) => c.event === "deleteMonitor")).toBeUndefined();
  });

  test("an unknown id exits 1 without sending deleteMonitor", async () => {
    const r = await run(sb, ["monitors", "delete", "404", "--yes"], creds(kuma.url));
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("monitor 404 not found");
    expect(kuma.calls.find((c) => c.event === "deleteMonitor")).toBeUndefined();
    expect(kuma.state.monitors.map((m) => m.id).sort((a, b) => a - b)).toEqual([2, 7, 9]);
  });

  test("Kuma's ok:false exits 1 with its message", async () => {
    kuma.state.fail.deleteMonitor = "cannot delete";
    const r = await run(sb, ["monitors", "delete", "7", "--yes"], creds(kuma.url));
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("cannot delete");
    expect(kuma.state.monitors.map((m) => m.id).sort((a, b) => a - b)).toEqual([2, 7, 9]);
  });

  test("--children exits 2 on 1.23 without sending deleteMonitor", async () => {
    const r = await run(sb, ["monitors", "delete", "7", "--yes", "--children"], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("--children needs Uptime Kuma >= 2.1.0");
    expect(kuma.calls.find((c) => c.event === "deleteMonitor")).toBeUndefined();
    expect(kuma.state.monitors.map((m) => m.id).sort((a, b) => a - b)).toEqual([2, 7, 9]);
  });

  describe("on Kuma 2.x", () => {
    beforeEach(async () => {
      await kuma.close();
      kuma = await startFakeKuma({
        profile: "2.x",
        monitors: [
          group(1, "root"),
          http(2, "child", { parent: 1 }),
          { ...group(3, "nested"), parent: 1 },
          http(4, "grandchild", { parent: 3 }),
          http(5, "other"),
        ],
      });
    });

    test("--children sends deleteChildren true and removes the whole subtree", async () => {
      const r = await run(sb, ["monitors", "delete", "1", "--yes", "--children"], creds(kuma.url));
      expect(r.code).toBe(0);
      expect(r.json()).toEqual({ id: 1, deleted: true });
      expect(kuma.calls.find((c) => c.event === "deleteMonitor")!.args).toEqual([1, true]);
      expect(kuma.state.monitors.map((m) => m.id)).toEqual([5]);
    });

    test("deleting a group without --children unlinks its children", async () => {
      const r = await run(sb, ["monitors", "delete", "1", "--yes"], creds(kuma.url));
      expect(r.code).toBe(0);
      // the id alone hits 2.x's shim, keeping the unlink behaviour
      expect(kuma.calls.find((c) => c.event === "deleteMonitor")!.args).toEqual([1]);
      expect(kuma.state.monitors.find((m) => m.id === 2)!.parent).toBeNull();
      expect(kuma.state.monitors.map((m) => m.id).sort((a, b) => a - b)).toEqual([2, 3, 4, 5]);
    });

    test("--children exits 2 on 2.0.x, where deleteChildren does not exist yet", async () => {
      kuma.state.info = { ...kuma.state.info, version: "2.0.2" };
      const r = await run(sb, ["monitors", "delete", "1", "--yes", "--children"], creds(kuma.url));
      expect(r.code).toBe(2);
      expect(r.stderr).toContain("--children needs Uptime Kuma >= 2.1.0");
      expect(r.stderr).toContain("2.0.2");
      expect(kuma.calls.find((c) => c.event === "deleteMonitor")).toBeUndefined();
    });
  });
});

describe("monitors clear-beats", () => {
  beforeEach(() => {
    kuma.state.beats = {
      7: [beat(7, 30, 1), beat(7, 10, 0, 1, "down")],
      2: [beat(2, 5, 1)],
    };
  });

  test("deletes the monitor's beats and prints { id, cleared: 'beats' }", async () => {
    const r = await run(sb, ["monitors", "clear-beats", "7", "--yes"], creds(kuma.url));
    expect(r.code).toBe(0);
    expect(r.json()).toEqual({ id: 7, cleared: "beats" });
    expect(kuma.calls.find((c) => c.event === "clearHeartbeats")!.args).toEqual([7]);
    expect(kuma.state.beats[7]).toEqual([]);
    expect(kuma.state.beats[2]).toHaveLength(1);
  });

  test("without --yes exits 2 before connecting", async () => {
    const r = await run(sb, ["monitors", "clear-beats", "7"], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("would clear beats of monitor 7");
    expect(r.stderr).toContain("--yes");
    expect(kuma.calls).toHaveLength(0);
  });

  test("an unknown monitor name exits 2 without sending clearHeartbeats", async () => {
    const r = await run(sb, ["monitors", "clear-beats", "abc", "--yes"], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('no monitor named "abc"');
    expect(kuma.calls.find((c) => c.event === "clearHeartbeats")).toBeUndefined();
  });

  test("an unknown id exits 1 without sending clearHeartbeats", async () => {
    const r = await run(sb, ["monitors", "clear-beats", "404", "--yes"], creds(kuma.url));
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("monitor 404 not found");
    expect(kuma.calls.find((c) => c.event === "clearHeartbeats")).toBeUndefined();
    expect(kuma.state.beats[7]).toHaveLength(2);
  });

  test("Kuma's ok:false exits 1 with its message", async () => {
    kuma.state.fail.clearHeartbeats = "cannot clear";
    const r = await run(sb, ["monitors", "clear-beats", "7", "--yes"], creds(kuma.url));
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("cannot clear");
    expect(kuma.state.beats[7]).toHaveLength(2);
  });
});

describe("monitors clear-events", () => {
  beforeEach(() => {
    kuma.state.beats = {
      7: [beat(7, 30, 1, 1, "up"), beat(7, 10, 0, 1, "down"), beat(7, 5, 1, 0, "ok")],
      2: [beat(2, 5, 0, 1, "keep")],
    };
  });

  test("clears msg and important on the monitor's beats and prints the result", async () => {
    const r = await run(sb, ["monitors", "clear-events", "7", "--yes"], creds(kuma.url));
    expect(r.code).toBe(0);
    expect(r.json()).toEqual({ id: 7, cleared: "events" });
    expect(kuma.calls.find((c) => c.event === "clearEvents")!.args).toEqual([7]);
    expect(kuma.state.beats[7]).toHaveLength(3);
    for (const b of kuma.state.beats[7]!) {
      expect(b.msg).toBe("");
      expect(b.important).toBe(0);
    }
    // other monitors keep their beats and flags
    expect(kuma.state.beats[2]![0]).toMatchObject({ msg: "keep", important: 1 });
    // 1.x re-pushes importantHeartbeatList after clearing
    expect(
      kuma.emitted.filter((e) => e.event === "importantHeartbeatList" && e.args[2] === true),
    ).toHaveLength(1);
  });

  test("without --yes exits 2 before connecting", async () => {
    const r = await run(sb, ["monitors", "clear-events", "7"], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("would clear events of monitor 7");
    expect(r.stderr).toContain("--yes");
    expect(kuma.calls).toHaveLength(0);
  });

  test("an unknown monitor name exits 2 without sending clearEvents", async () => {
    const r = await run(sb, ["monitors", "clear-events", "abc", "--yes"], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('no monitor named "abc"');
    expect(kuma.calls.find((c) => c.event === "clearEvents")).toBeUndefined();
  });

  test("an unknown id exits 1 without sending clearEvents", async () => {
    const r = await run(sb, ["monitors", "clear-events", "404", "--yes"], creds(kuma.url));
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("monitor 404 not found");
    expect(kuma.calls.find((c) => c.event === "clearEvents")).toBeUndefined();
    expect(kuma.state.beats[7]).toHaveLength(3);
  });

  test("Kuma's ok:false exits 1 with its message", async () => {
    kuma.state.fail.clearEvents = "cannot clear";
    const r = await run(sb, ["monitors", "clear-events", "7", "--yes"], creds(kuma.url));
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("cannot clear");
    expect(kuma.state.beats[7]![0]).toMatchObject({ msg: "up", important: 1 });
  });

  test("on 2.x does not re-push importantHeartbeatList", async () => {
    const k2 = await startFakeKuma({
      profile: "2.x",
      monitors: [http(7, "Taba")],
      beats: { 7: [beat(7, 30, 1, 1, "up")] },
    });
    try {
      const r = await run(sb, ["monitors", "clear-events", "7", "--yes"], creds(k2.url));
      expect(r.code).toBe(0);
      expect(
        k2.emitted.filter((e) => e.event === "importantHeartbeatList" && e.args[2] === true),
      ).toHaveLength(0);
    } finally {
      await k2.close();
    }
  });
});

describe("monitor tags", () => {
  // monitor_tag⋈tag join rows as monitor.toJSON sends them
  const mt = (
    id: number,
    monitor_id: number,
    tag_id: number,
    value: string | null,
    name: string,
  ) => ({ id, monitor_id, tag_id, value, name, color: "#ff0000" });

  beforeEach(() => {
    kuma.state.tags = [
      { id: 5, name: "prod", color: "#ff0000" },
      { id: 6, name: "staging", color: "#00ff00" },
      { id: 7, name: "edge", color: "#0000ff" },
    ];
    kuma.state.monitors.find((m) => m.id === 7)!.tags = [
      mt(1, 7, 5, "", "prod"),
      mt(2, 7, 6, null, "staging"),
    ];
    kuma.state.monitors.find((m) => m.id === 9)!.tags = [
      mt(3, 9, 5, "prod", "prod"),
      mt(4, 9, 5, "old", "prod"),
      mt(5, 9, 7, "eu", "edge"),
    ];
  });

  const tagsOf = (id: number) =>
    (kuma.state.monitors.find((m) => m.id === id)!.tags ?? []) as any[];

  describe("monitors tag", () => {
    test("attaches a tag with the default empty value", async () => {
      const r = await run(sb, ["monitors", "tag", "2", "--tag", "5"], creds(kuma.url));
      expect(r.code).toBe(0);
      expect(r.json()).toEqual({ id: 2, tagId: 5, value: "" });
      expect(kuma.calls.find((c) => c.event === "addMonitorTag")!.args).toEqual([5, 2, ""]);
      expect(tagsOf(2)).toHaveLength(1);
      expect(tagsOf(2)[0]).toMatchObject({ tag_id: 5, value: "", name: "prod" });
    });

    test("resolves a monitor name to its id", async () => {
      const r = await run(sb, ["monitors", "tag", "dav", "--tag", "5"], creds(kuma.url));
      expect(r.code).toBe(0);
      expect(r.json()).toEqual({ id: 2, tagId: 5, value: "" });
      expect(kuma.calls.find((c) => c.event === "addMonitorTag")!.args).toEqual([5, 2, ""]);
    });

    test("attaches a tag with --value", async () => {
      const r = await run(
        sb,
        ["monitors", "tag", "2", "--tag", "5", "--value", "prod"],
        creds(kuma.url),
      );
      expect(r.code).toBe(0);
      expect(r.json()).toEqual({ id: 2, tagId: 5, value: "prod" });
      expect(kuma.calls.find((c) => c.event === "addMonitorTag")!.args).toEqual([5, 2, "prod"]);
    });

    test("the same tag+value exits 3 without sending addMonitorTag", async () => {
      const r = await run(
        sb,
        ["monitors", "tag", "9", "--tag", "5", "--value", "prod"],
        creds(kuma.url),
      );
      expect(r.code).toBe(3);
      expect(r.json()).toEqual({ id: 9, tagId: 5, value: "prod", skipped: true });
      expect(kuma.calls.find((c) => c.event === "addMonitorTag")).toBeUndefined();
    });

    test("the same tag with a different value is attached", async () => {
      const r = await run(
        sb,
        ["monitors", "tag", "9", "--tag", "5", "--value", "new"],
        creds(kuma.url),
      );
      expect(r.code).toBe(0);
      expect(kuma.calls.find((c) => c.event === "addMonitorTag")).toBeDefined();
    });

    test("a stored null value does not match the default empty value", async () => {
      const r = await run(sb, ["monitors", "tag", "7", "--tag", "6"], creds(kuma.url));
      expect(r.code).toBe(0);
      expect(kuma.calls.find((c) => c.event === "addMonitorTag")!.args).toEqual([6, 7, ""]);
    });

    test("an unknown monitor exits 1", async () => {
      const r = await run(sb, ["monitors", "tag", "404", "--tag", "5"], creds(kuma.url));
      expect(r.code).toBe(1);
      expect(r.stderr).toContain("monitor 404 not found");
      expect(kuma.calls.find((c) => c.event === "addMonitorTag")).toBeUndefined();
    });

    test("an unknown tag exits 1 without sending addMonitorTag", async () => {
      const r = await run(sb, ["monitors", "tag", "2", "--tag", "99"], creds(kuma.url));
      expect(r.code).toBe(1);
      expect(r.stderr).toContain("tag 99 not found");
      expect(kuma.calls.find((c) => c.event === "addMonitorTag")).toBeUndefined();
    });

    test("Kuma's ok:false exits 1 with its message", async () => {
      kuma.state.fail.addMonitorTag = "FOREIGN KEY constraint failed";
      const r = await run(sb, ["monitors", "tag", "2", "--tag", "5"], creds(kuma.url));
      expect(r.code).toBe(1);
      expect(r.stderr).toContain("FOREIGN KEY constraint failed");
      expect(tagsOf(2)).toHaveLength(0);
    });

    test("an invalid --tag exits 2 before connecting", async () => {
      const r = await run(sb, ["monitors", "tag", "2", "--tag", "abc"], creds(kuma.url));
      expect(r.code).toBe(2);
      expect(kuma.calls).toHaveLength(0);
    });

    test("an unknown monitor name exits 2 without sending addMonitorTag", async () => {
      const r = await run(sb, ["monitors", "tag", "abc", "--tag", "5"], creds(kuma.url));
      expect(r.code).toBe(2);
      expect(r.stderr).toContain('no monitor named "abc"');
      expect(kuma.calls.find((c) => c.event === "addMonitorTag")).toBeUndefined();
    });
  });

  describe("monitors untag", () => {
    test("removes the matching tag+value", async () => {
      const r = await run(sb, ["monitors", "untag", "7", "--tag", "5"], creds(kuma.url));
      expect(r.code).toBe(0);
      expect(r.json()).toEqual({ id: 7, tagId: 5, value: "", removed: true });
      expect(kuma.calls.find((c) => c.event === "deleteMonitorTag")!.args).toEqual([5, 7, ""]);
      expect(tagsOf(7).map((t) => t.tag_id)).toEqual([6]);
    });

    test("resolves a monitor name to its id", async () => {
      const r = await run(sb, ["monitors", "untag", "Taba", "--tag", "5"], creds(kuma.url));
      expect(r.code).toBe(0);
      expect(r.json()).toEqual({ id: 7, tagId: 5, value: "", removed: true });
      expect(kuma.calls.find((c) => c.event === "deleteMonitorTag")!.args).toEqual([5, 7, ""]);
    });

    test("removes only the row with the given value", async () => {
      const r = await run(
        sb,
        ["monitors", "untag", "9", "--tag", "5", "--value", "prod"],
        creds(kuma.url),
      );
      expect(r.code).toBe(0);
      expect(r.json()).toEqual({ id: 9, tagId: 5, value: "prod", removed: true });
      expect(
        tagsOf(9)
          .filter((t) => t.tag_id === 5)
          .map((t) => t.value),
      ).toEqual(["old"]);
    });

    test("a tag+value that is not attached exits 1", async () => {
      const r = await run(
        sb,
        ["monitors", "untag", "9", "--tag", "5", "--value", "missing"],
        creds(kuma.url),
      );
      expect(r.code).toBe(1);
      expect(kuma.calls.find((c) => c.event === "deleteMonitorTag")).toBeUndefined();
    });

    test("a monitor without the tag exits 1", async () => {
      const r = await run(sb, ["monitors", "untag", "2", "--tag", "5"], creds(kuma.url));
      expect(r.code).toBe(1);
      expect(kuma.calls.find((c) => c.event === "deleteMonitorTag")).toBeUndefined();
    });

    test("a stored null value exits 1 because deleteMonitorTag cannot match it", async () => {
      const r = await run(sb, ["monitors", "untag", "7", "--tag", "6"], creds(kuma.url));
      expect(r.code).toBe(1);
      expect(r.stderr).toContain("null");
      expect(kuma.calls.find((c) => c.event === "deleteMonitorTag")).toBeUndefined();
    });

    test("an explicit non-empty --value against a null row gets the generic message", async () => {
      const r = await run(
        sb,
        ["monitors", "untag", "7", "--tag", "6", "--value", "prod"],
        creds(kuma.url),
      );
      expect(r.code).toBe(1);
      expect(r.stderr).toContain('does not have tag 6 with value "prod"');
      expect(r.stderr).not.toContain("null value");
      expect(kuma.calls.find((c) => c.event === "deleteMonitorTag")).toBeUndefined();
    });

    test("an unknown monitor exits 1", async () => {
      const r = await run(sb, ["monitors", "untag", "404", "--tag", "5"], creds(kuma.url));
      expect(r.code).toBe(1);
      expect(r.stderr).toContain("monitor 404 not found");
      expect(kuma.calls.find((c) => c.event === "deleteMonitorTag")).toBeUndefined();
    });

    test("an unknown monitor name exits 2 without sending deleteMonitorTag", async () => {
      const r = await run(sb, ["monitors", "untag", "abc", "--tag", "5"], creds(kuma.url));
      expect(r.code).toBe(2);
      expect(r.stderr).toContain('no monitor named "abc"');
      expect(kuma.calls.find((c) => c.event === "deleteMonitorTag")).toBeUndefined();
    });
  });

  describe("monitors retag", () => {
    test("sets the value on the tag's row and leaves other tags alone", async () => {
      const r = await run(
        sb,
        ["monitors", "retag", "7", "--tag", "5", "--value", "z"],
        creds(kuma.url),
      );
      expect(r.code).toBe(0);
      expect(r.json()).toEqual({ id: 7, tagId: 5, value: "z" });
      expect(kuma.calls.find((c) => c.event === "editMonitorTag")!.args).toEqual([5, 7, "z"]);
      const rows = tagsOf(7);
      expect(rows.find((t) => t.tag_id === 5)!.value).toBe("z");
      expect(rows.find((t) => t.tag_id === 6)!.value).toBeNull();
    });

    test("resolves a monitor name to its id", async () => {
      const r = await run(
        sb,
        ["monitors", "retag", "Taba", "--tag", "5", "--value", "z"],
        creds(kuma.url),
      );
      expect(r.code).toBe(0);
      expect(r.json()).toEqual({ id: 7, tagId: 5, value: "z" });
      expect(kuma.calls.find((c) => c.event === "editMonitorTag")!.args).toEqual([5, 7, "z"]);
    });

    test("a tag attached more than once exits 1 and points at untag + tag", async () => {
      const r = await run(
        sb,
        ["monitors", "retag", "9", "--tag", "5", "--value", "z"],
        creds(kuma.url),
      );
      expect(r.code).toBe(1);
      expect(r.stderr).toContain("untag + tag");
      expect(kuma.calls.find((c) => c.event === "editMonitorTag")).toBeUndefined();
      expect(
        tagsOf(9)
          .filter((t) => t.tag_id === 5)
          .map((t) => t.value),
      ).toEqual(["prod", "old"]);
    });

    test("a monitor without the tag exits 1 without sending editMonitorTag", async () => {
      const r = await run(
        sb,
        ["monitors", "retag", "2", "--tag", "5", "--value", "x"],
        creds(kuma.url),
      );
      expect(r.code).toBe(1);
      expect(r.stderr).toContain("does not have tag 5");
      expect(kuma.calls.find((c) => c.event === "editMonitorTag")).toBeUndefined();
    });

    test("an unknown monitor exits 1", async () => {
      const r = await run(
        sb,
        ["monitors", "retag", "404", "--tag", "5", "--value", "x"],
        creds(kuma.url),
      );
      expect(r.code).toBe(1);
      expect(kuma.calls.find((c) => c.event === "editMonitorTag")).toBeUndefined();
    });

    test("without --value exits 2 before connecting", async () => {
      const r = await run(sb, ["monitors", "retag", "9", "--tag", "5"], creds(kuma.url));
      expect(r.code).toBe(2);
      expect(kuma.calls).toHaveLength(0);
    });
  });

  describe("monitors list --tag / get tags", () => {
    test("list --tag keeps only monitors with that exact tag name", async () => {
      const r = await run(sb, ["monitors", "list", "--tag", "prod"], creds(kuma.url));
      expect(r.code).toBe(0);
      expect(r.json().map((m: any) => m.id)).toEqual([7, 9]);
    });

    test("list --tag is case-sensitive and matches no partial names", async () => {
      for (const name of ["Prod", "pro"]) {
        const r = await run(sb, ["monitors", "list", "--tag", name], creds(kuma.url));
        expect(r.code).toBe(0);
        expect(r.json()).toEqual([]);
      }
    });

    test("list --tag combines with --name", async () => {
      const both = await run(
        sb,
        ["monitors", "list", "--name", "TAB", "--tag", "prod"],
        creds(kuma.url),
      );
      expect(both.json().map((m: any) => m.id)).toEqual([7]);
      const none = await run(
        sb,
        ["monitors", "list", "--name", "dav", "--tag", "prod"],
        creds(kuma.url),
      );
      expect(none.json()).toEqual([]);
    });

    test("list rows carry tags as { tagId, name, value }", async () => {
      const r = await run(sb, ["monitors", "list", "--tag", "staging"], creds(kuma.url));
      expect(r.code).toBe(0);
      expect(r.json()).toEqual([
        {
          id: 7,
          name: "Taba",
          type: "http",
          active: true,
          url: "https://Taba.example.com",
          hostname: null,
          port: null,
          interval: 60,
          parent: null,
          notificationIDList: [3, 5],
          tags: [
            { tagId: 5, name: "prod", value: "" },
            { tagId: 6, name: "staging", value: null },
          ],
        },
      ]);
    });

    test("get prints the normalized tags in Kuma's tag-name order", async () => {
      const r = await run(sb, ["monitors", "get", "9"], creds(kuma.url));
      expect(r.code).toBe(0);
      expect(r.json().tags).toEqual([
        { tagId: 7, name: "edge", value: "eu" },
        { tagId: 5, name: "prod", value: "prod" },
        { tagId: 5, name: "prod", value: "old" },
      ]);
    });

    // 2.x's batched join has no ORDER BY — the fake forwards the seeded
    // (unsorted) order, so name order in the output comes from the CLI
    test("on 2.x get and list sort the tags the server sends unordered", async () => {
      const k2 = await startFakeKuma({
        profile: "2.x",
        monitors: [
          http(9, "trade1 push", {
            type: "push",
            url: null,
            tags: [
              mt(3, 9, 5, "prod", "prod"),
              mt(4, 9, 5, "old", "prod"),
              mt(5, 9, 7, "eu", "edge"),
            ],
          }),
        ],
      });
      try {
        const expected = [
          { tagId: 7, name: "edge", value: "eu" },
          { tagId: 5, name: "prod", value: "prod" },
          { tagId: 5, name: "prod", value: "old" },
        ];
        const g = await run(sb, ["monitors", "get", "9"], creds(k2.url));
        expect(g.code).toBe(0);
        expect(g.json().tags).toEqual(expected);
        const l = await run(sb, ["monitors", "list"], creds(k2.url));
        expect(l.code).toBe(0);
        expect(l.json()[0].tags).toEqual(expected);
      } finally {
        await k2.close();
      }
    });

    // sqlite's BINARY collation orders by UTF-8 bytes: a fullwidth name
    // (EF…) sorts before an emoji (F0…), where UTF-16 code units would
    // put the emoji's lead surrogate (D83D) first
    test("on 2.x the tag sort orders non-BMP names by UTF-8 bytes like 1.x", async () => {
      const k2 = await startFakeKuma({
        profile: "2.x",
        monitors: [
          http(9, "trade1 push", {
            type: "push",
            url: null,
            tags: [mt(3, 9, 5, "a", "😀"), mt(4, 9, 6, "b", "Ａ")],
          }),
        ],
      });
      try {
        const g = await run(sb, ["monitors", "get", "9"], creds(k2.url));
        expect(g.code).toBe(0);
        expect(g.json().tags).toEqual([
          { tagId: 6, name: "Ａ", value: "b" },
          { tagId: 5, name: "😀", value: "a" },
        ]);
      } finally {
        await k2.close();
      }
    });

    test("get on a monitor without tags prints an empty array", async () => {
      const r = await run(sb, ["monitors", "get", "2"], creds(kuma.url));
      expect(r.code).toBe(0);
      expect(r.json().tags).toEqual([]);
    });

    test("edit prints the normalized tags like get", async () => {
      const r = await run(sb, ["monitors", "edit", "7", "--set", "maxretries=1"], creds(kuma.url));
      expect(r.code).toBe(0);
      expect(r.json().tags).toEqual([
        { tagId: 5, name: "prod", value: "" },
        { tagId: 6, name: "staging", value: null },
      ]);
    });
  });

  describe("monitors add --tag", () => {
    test("attaches each --tag after add and prints them", async () => {
      const r = await run(
        sb,
        [
          "monitors",
          "add",
          "--type",
          "push",
          "--name",
          "tagged",
          "--paused",
          "--tag",
          "5:prod",
          "--tag",
          "6",
        ],
        creds(kuma.url),
      );
      expect(r.code).toBe(0);
      const out = r.json();
      const id = out.id as number;
      expect(out.tags).toEqual([
        { tagId: 5, name: "prod", value: "prod" },
        { tagId: 6, name: "staging", value: "" },
      ]);
      const calls = kuma.calls.filter((c) => c.event === "addMonitorTag");
      expect(calls.map((c) => c.args)).toEqual([
        [5, id, "prod"],
        [6, id, ""],
      ]);
      const stored = kuma.state.monitors.find((m) => m.id === id)!;
      expect((stored.tags as any[]).map((t) => [t.tag_id, t.value])).toEqual([
        [5, "prod"],
        [6, ""],
      ]);
    });

    test("an unknown tag id exits 1 before add is sent", async () => {
      const r = await run(
        sb,
        ["monitors", "add", "--type", "push", "--name", "tagged2", "--tag", "99:x"],
        creds(kuma.url),
      );
      expect(r.code).toBe(1);
      expect(r.stderr).toContain("tag 99 not found");
      expect(addCalls()).toHaveLength(0);
      expect(kuma.calls.find((c) => c.event === "addMonitorTag")).toBeUndefined();
    });

    test.each(["abc", ":prod", "x:1"])(
      "a malformed --tag %p exits 2 before connecting",
      async (spec) => {
        const r = await run(
          sb,
          ["monitors", "add", "--type", "push", "--name", "tagged3", "--tag", spec],
          creds(kuma.url),
        );
        expect(r.code).toBe(2);
        expect(kuma.calls).toHaveLength(0);
      },
    );

    test("a failed addMonitorTag exits 1 and prints the tags attached so far", async () => {
      kuma.state.fail.addMonitorTag = "FOREIGN KEY constraint failed";
      const r = await run(
        sb,
        [
          "monitors",
          "add",
          "--type",
          "push",
          "--name",
          "tagged4",
          "--paused",
          "--tag",
          "5:a",
          "--tag",
          "6:b",
        ],
        creds(kuma.url),
      );
      expect(r.code).toBe(1);
      const out = r.json();
      expect(out.name).toBe("tagged4");
      expect(out.tags).toEqual([]);
      // the monitor was created even though tagging failed
      expect(kuma.state.monitors.find((m) => m.id === out.id)).toBeDefined();
    });

    test("the same-name skip wins over --tag", async () => {
      const r = await run(
        sb,
        ["monitors", "add", "--type", "push", "--name", "Taba", "--tag", "5:x"],
        creds(kuma.url),
      );
      expect(r.code).toBe(3);
      expect(r.json()).toEqual({ id: 7, name: "Taba", skipped: true });
      expect(addCalls()).toHaveLength(0);
      expect(kuma.calls.find((c) => c.event === "addMonitorTag")).toBeUndefined();
    });

    test("a --tag value may contain colons", async () => {
      const r = await run(
        sb,
        ["monitors", "add", "--type", "push", "--name", "colon", "--paused", "--tag", "5:a:b"],
        creds(kuma.url),
      );
      expect(r.code).toBe(0);
      const out = r.json();
      expect(out.tags).toEqual([{ tagId: 5, name: "prod", value: "a:b" }]);
      expect(kuma.calls.find((c) => c.event === "addMonitorTag")!.args).toEqual([5, out.id, "a:b"]);
    });

    test("the same tag id and value twice exits 2 before connecting", async () => {
      const r = await run(
        sb,
        ["monitors", "add", "--type", "push", "--name", "dup", "--tag", "5:a", "--tag", "5:a"],
        creds(kuma.url),
      );
      expect(r.code).toBe(2);
      expect(r.stderr).toContain("duplicate --tag 5:a");
      expect(kuma.calls).toHaveLength(0);
    });

    test("the same tag id with different values is allowed", async () => {
      const r = await run(
        sb,
        [
          "monitors",
          "add",
          "--type",
          "push",
          "--name",
          "twice",
          "--paused",
          "--tag",
          "5:a",
          "--tag",
          "5:b",
        ],
        creds(kuma.url),
      );
      expect(r.code).toBe(0);
      expect(kuma.calls.filter((c) => c.event === "addMonitorTag")).toHaveLength(2);
    });

    test("a failed second attach exits 1, prints the first tag and names the failure", async () => {
      kuma.state.fail.addMonitorTag = [null, "FOREIGN KEY constraint failed"];
      const r = await run(
        sb,
        [
          "monitors",
          "add",
          "--type",
          "push",
          "--name",
          "partial",
          "--paused",
          "--tag",
          "5:a",
          "--tag",
          "6:b",
          "--tag",
          "7:c",
        ],
        creds(kuma.url),
      );
      expect(r.code).toBe(1);
      const out = r.json();
      expect(out.tags).toEqual([{ tagId: 5, name: "prod", value: "a" }]);
      const calls = kuma.calls.filter((c) => c.event === "addMonitorTag");
      expect(calls).toHaveLength(2);
      expect(calls[1]!.args).toEqual([6, out.id, "b"]);
      expect(r.stderr).toContain("tag 6");
      expect(r.stderr).toContain("FOREIGN KEY constraint failed");
      expect(r.stderr).toContain("created");
      // the monitor exists even though the third tag was never sent
      expect(kuma.state.monitors.find((m) => m.id === out.id)).toBeDefined();
    });

    test("a disconnect during attach exits 2 like every other timeout", async () => {
      kuma.state.disconnectOn = "addMonitorTag";
      const r = await run(
        sb,
        ["monitors", "add", "--type", "push", "--name", "dc", "--paused", "--tag", "5:a"],
        creds(kuma.url),
      );
      expect(r.code).toBe(2);
      expect(r.json().name).toBe("dc");
      expect(kuma.state.monitors.find((m) => m.name === "dc")).toBeDefined();
    });
  });
});

describe("monitor names", () => {
  test("get resolves an exact monitor name to its id", async () => {
    const r = await run(sb, ["monitors", "get", "Taba"], creds(kuma.url));
    expect(r.code).toBe(0);
    expect(r.json().id).toBe(7);
    expect(r.json().name).toBe("Taba");
  });

  test("get matches names exactly, not by substring", async () => {
    const r = await run(sb, ["monitors", "get", "Tab"], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('no monitor named "Tab"');
  });

  test("an unknown monitor name exits 2 naming it", async () => {
    const r = await run(sb, ["monitors", "get", "No Such"], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('no monitor named "No Such"');
  });

  test("an ambiguous monitor name exits 2 naming the candidate ids", async () => {
    kuma.state.monitors.push(http(30, "dup"), http(31, "dup"));
    const r = await run(sb, ["monitors", "get", "dup"], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('monitor name "dup" is ambiguous: ids 30, 31');
  });

  test("pause and resume resolve names and send the numeric ids", async () => {
    const p = await run(sb, ["monitors", "pause", "Taba"], creds(kuma.url));
    expect(p.code).toBe(0);
    expect(p.json()).toEqual({ id: 7, active: false });
    const r = await run(sb, ["monitors", "resume", "dav"], creds(kuma.url));
    expect(r.code).toBe(0);
    expect(r.json()).toEqual({ id: 2, active: true });
    expect(kuma.calls.find((c) => c.event === "pauseMonitor")!.args).toEqual([7]);
    expect(kuma.calls.find((c) => c.event === "resumeMonitor")!.args).toEqual([2]);
  });

  test("delete resolves a name and sends the numeric id", async () => {
    const r = await run(sb, ["monitors", "delete", "Taba", "--yes"], creds(kuma.url));
    expect(r.code).toBe(0);
    expect(r.json()).toEqual({ id: 7, deleted: true });
    expect(kuma.calls.find((c) => c.event === "deleteMonitor")!.args).toEqual([7]);
  });

  test("edit resolves a name and sends the numeric id", async () => {
    const r = await run(sb, ["monitors", "edit", "Taba", "--set", "maxretries=3"], creds(kuma.url));
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.id).toBe(7);
    expect(sent.maxretries).toBe(3);
  });

  test("clear-beats and clear-events resolve names", async () => {
    const b = await run(sb, ["monitors", "clear-beats", "Taba", "--yes"], creds(kuma.url));
    expect(b.code).toBe(0);
    expect(b.json()).toEqual({ id: 7, cleared: "beats" });
    const e = await run(sb, ["monitors", "clear-events", "dav", "--yes"], creds(kuma.url));
    expect(e.code).toBe(0);
    expect(e.json()).toEqual({ id: 2, cleared: "events" });
    expect(kuma.calls.find((c) => c.event === "clearHeartbeats")!.args).toEqual([7]);
    expect(kuma.calls.find((c) => c.event === "clearEvents")!.args).toEqual([2]);
  });

  test("add --parent resolves a group monitor name", async () => {
    kuma.state.monitors.push(group(20, "Core Services"));
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "push",
        "--name",
        "child",
        "--paused",
        "--parent",
        "Core Services",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.parent).toBe(20);
  });

  test("add --parent with an unknown group name exits 2", async () => {
    const r = await run(
      sb,
      ["monitors", "add", "--type", "push", "--name", "child", "--paused", "--parent", "No Group"],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('no monitor named "No Group"');
    expect(addCalls()).toHaveLength(0);
  });

  test("add with an existing name skips before resolving a bad --parent name", async () => {
    const r = await run(
      sb,
      ["monitors", "add", "--type", "push", "--name", "Taba", "--parent", "No Group"],
      creds(kuma.url),
    );
    expect(r.code).toBe(3);
    expect(r.json()).toEqual({ id: 7, name: "Taba", skipped: true });
    expect(addCalls()).toHaveLength(0);
  });

  test("add with an existing name skips before resolving a bad --notification-id name", async () => {
    const r = await run(
      sb,
      ["monitors", "add", "--type", "push", "--name", "Taba", "--notification-id", "No Such"],
      creds(kuma.url),
    );
    expect(r.code).toBe(3);
    expect(r.json()).toEqual({ id: 7, name: "Taba", skipped: true });
    expect(addCalls()).toHaveLength(0);
  });

  test("add --notifications-from resolves a monitor name", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "push",
        "--name",
        "copy",
        "--paused",
        "--notifications-from",
        "Taba",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.notificationIDList).toEqual({ "3": true, "5": true });
  });

  test("add --notification-id resolves a notification name", async () => {
    kuma.state.notifications.push({
      id: 8,
      name: "ops alerts",
      active: true,
      isDefault: false,
      userId: 1,
      config: JSON.stringify({ type: "ntfy" }),
    });
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "push",
        "--name",
        "ntfyd",
        "--paused",
        "--notification-id",
        "ops alerts",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = addCalls()[0]!.args[0] as Record<string, any>;
    expect(sent.notificationIDList).toEqual({ "8": true });
  });

  test("add --notification-id with an unknown name exits 2", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "push",
        "--name",
        "ntfyd",
        "--paused",
        "--notification-id",
        "No Such",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('no notification named "No Such"');
    expect(addCalls()).toHaveLength(0);
  });

  test("edit --parent resolves a group monitor name", async () => {
    kuma.state.monitors.push(group(20, "Core Services"));
    const r = await run(
      sb,
      ["monitors", "edit", "Taba", "--parent", "Core Services"],
      creds(kuma.url),
    );
    expect(r.code).toBe(0);
    const sent = kuma.calls.find((c) => c.event === "editMonitor")!.args[0] as Record<string, any>;
    expect(sent.id).toBe(7);
    expect(sent.parent).toBe(20);
  });

  test("edit --parent naming the monitor itself by name exits 2 after resolving", async () => {
    const r = await run(sb, ["monitors", "edit", "Taba", "--parent", "Taba"], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("parent cannot be the monitor itself");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("edit --parent mixing a numeric id and a name still catches self-parenting", async () => {
    const r = await run(sb, ["monitors", "edit", "7", "--parent", "Taba"], creds(kuma.url));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("parent cannot be the monitor itself");
    expect(kuma.calls.find((c) => c.event === "editMonitor")).toBeUndefined();
  });

  test("a positive integer always wins over a monitor named like it", async () => {
    kuma.state.monitors.push(http(5, "five"), http(50, "5"));
    const r = await run(sb, ["monitors", "get", "5"], creds(kuma.url));
    expect(r.code).toBe(0);
    expect(r.json().id).toBe(5);
    expect(r.json().name).toBe("five");
  });

  test("add --parent resolving to a non-group monitor exits 1", async () => {
    const r = await run(
      sb,
      ["monitors", "add", "--type", "push", "--name", "child", "--paused", "--parent", "Taba"],
      creds(kuma.url),
    );
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("group");
    expect(addCalls()).toHaveLength(0);
  });

  // Kuma proxies carry no name (proxyList rows have only host/port/...), so
  // --proxy-id stays a positive integer id and a name is refused before
  // connecting like any other non-numeric value.
  test("--proxy-id stays id-only: a name exits 2 before connecting", async () => {
    const r = await run(
      sb,
      [
        "monitors",
        "add",
        "--type",
        "http",
        "--name",
        "px",
        "--url",
        "http://x.example.com",
        "--proxy-id",
        "my proxy",
      ],
      creds(kuma.url),
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("positive integer");
    expect(kuma.calls).toHaveLength(0);
  });
});
