import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { Log, LogLevel, Miniflare, convertV4MiniflareOptions } from "miniflare";
import { digest, token } from "../src/security.mjs";
import { TAG_SCHEMA } from "../src/tag-schema.mjs";

const ORIGIN = "https://tags.test";

function migrationStatements(sql) {
  const statements = [];
  let pending = "";
  for (const line of sql.split("\n")) {
    if (line.trimStart().startsWith("--")) continue;
    pending += line + "\n";
    const statement = pending.trim();
    const complete = statement.startsWith("CREATE TRIGGER")
      ? /^END;\s*$/.test(line.trimStart())
      : line.trimEnd().endsWith(";");
    if (complete) {
      statements.push(statement);
      pending = "";
    }
  }
  assert.equal(pending.trim(), "");
  return statements;
}

test("Client and appointment tags Worker + D1", async (t) => {
  const modules = [
    "worker.mjs",
    ...(await readdir("src")).filter(
      (file) => file.endsWith(".mjs") && file !== "worker.mjs",
    ),
  ];
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: modules.map((file) => ({
        type: "ESModule",
        path: resolve("src", file),
      })),
      modulesRoot: resolve("src"),
      compatibilityDate: "2026-09-22",
      compatibilityFlags: ["nodejs_compat"],
      bindings: { APP_ORIGIN: ORIGIN, APP_ENV: "test", EMAIL_ENABLED: "false" },
      d1Databases: { DB: "tags-tests" },
      log: new Log(LogLevel.ERROR),
    }),
  );
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  for (const statement of migrationStatements(
    await readFile("migrations/0001_core.sql", "utf8"),
  ))
    await db.prepare(statement).run();

  const sessions = new Map();
  async function startSession(role, therapistId = null) {
    const raw = token();
    const csrf = token();
    const createdAt = new Date().toISOString();
    await db
      .prepare(
        "INSERT INTO users(id,email,name,password_hash,role,therapist_id,created_at) VALUES(?,?,?,?,?,?,?)",
      )
      .bind(
        role,
        role + "@example.test",
        role,
        "fictional-fixture",
        role,
        therapistId,
        createdAt,
      )
      .run();
    await db
      .prepare(
        "INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at) VALUES(?,?,?,?,?)",
      )
      .bind(digest(raw), role, csrf, Date.now() + 3_600_000, createdAt)
      .run();
    sessions.set(role, { raw, csrf });
  }
  async function request(
    path,
    { method = "GET", body, role = "owner", headers = {} } = {},
  ) {
    const session = sessions.get(role);
    const response = await mf.dispatchFetch(ORIGIN + "/api" + path, {
      method,
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        ...(session
          ? {
              cookie: "__Host-rei_session=" + session.raw,
              "x-csrf-token": session.csrf,
            }
          : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  }
  const write = (method, path, body, role) =>
    request(path, { method, body, role });
  function expect(result, status) {
    assert.equal(result.status, status, JSON.stringify(result.data));
    return result.data;
  }
  async function create(path, body, role) {
    return expect(await write("POST", path, body, role), 201);
  }
  async function makeClient(name) {
    return (await create("/clients", { name })).id;
  }

  await startSession("owner");
  await startSession("reception");
  const therapistId = (
    await create("/therapists", { name: "Fictional tag therapist" })
  ).id;
  await startSession("therapist", therapistId);
  const serviceId = (
    await create("/services", {
      name: "Fictional tag treatment",
      duration: 60,
      priceCents: 470000,
      color: "#2e87a0",
    })
  ).id;

  function tagsPath(clientId, appointmentId) {
    const params = new URLSearchParams();
    if (clientId) params.set("clientId", clientId);
    if (appointmentId) params.set("appointmentId", appointmentId);
    return "/tags?" + params;
  }
  const tagState = async (clientId, appointmentId, role) =>
    expect(await request(tagsPath(clientId, appointmentId), { role }), 200);
  function suggestionPath(scope, query) {
    return "/tags/suggestions?" + new URLSearchParams({ scope, q: query });
  }
  const suggestions = async (scope, query, role) =>
    expect(await request(suggestionPath(scope, query), { role }), 200).tags;
  const patchClient = (clientId, add, remove = [], role) =>
    write("PATCH", "/tags/clients/" + clientId, { add, remove }, role);

  let dayOffset = 1;
  const day = () =>
    new Date(Date.UTC(2031, 1, dayOffset++)).toISOString().slice(0, 10);
  const appointmentInput = (extra = {}) => ({
    date: day(),
    start: 600,
    duration: 60,
    therapistId,
    serviceId,
    roomId: "r1",
    bed: 0,
    status: "booked",
    clientId: null,
    requestedTherapistId: null,
    note: "",
    ...extra,
  });
  const createAppointment = async (extra, role) =>
    (await create("/appointments", appointmentInput(extra), role)).appointment;
  const editAppointment = (appointment, extra = {}, role) =>
    write(
      "PUT",
      "/appointments/" + appointment.id,
      {
        date: appointment.date,
        start: appointment.start,
        duration: appointment.duration,
        therapistId: appointment.therapistId,
        serviceId: appointment.serviceId,
        roomId: appointment.roomId,
        bed: appointment.bed,
        status: appointment.status,
        clientId: appointment.clientId,
        requestedTherapistId: appointment.requestedTherapistId,
        note: appointment.note,
        version: appointment.version,
        ...extra,
      },
      role,
    );
  async function calendar(date, role) {
    const query = new URLSearchParams({ from: date, to: date });
    return expect(await request("/appointments?" + query, { role }), 200)
      .appointments;
  }

  await t.test(
    "calendar and save expose a tag indicator only to operators",
    async () => {
      const tagsTable = () =>
        db
          .prepare(
            "SELECT name FROM sqlite_schema WHERE name='appointment_tags'",
          )
          .first();
      const firstClient = await makeClient("Fictional badge client");
      const otherClient = await makeClient("Fictional untagged badge client");
      assert.equal(await tagsTable(), null);

      const date = day();
      assert.deepEqual(await calendar(date, "therapist"), []);
      assert.equal(await tagsTable(), null);
      const first = await createAppointment(
        { clientId: firstClient, date },
        "reception",
      );
      assert.equal(first.hasTags, false);

      const clientLabel = "Private calendar badge client label";
      const visitLabel = "Private calendar badge visit label";
      const delta = (add, remove = []) => ({
        appointment: { add, remove },
      });
      async function assertCalendarIndicator(appointment, expected) {
        for (const role of ["owner", "reception", "therapist"]) {
          const row = (await calendar(appointment.date, role)).find(
            ({ id }) => id === appointment.id,
          );
          assert.ok(row);
          if (role === "therapist")
            assert.equal(Object.hasOwn(row, "hasTags"), false);
          else assert.equal(row.hasTags, expected);
          assert.doesNotMatch(JSON.stringify(row), /Private calendar badge/);
        }
      }
      await assertCalendarIndicator(first, false);

      expect(await patchClient(firstClient, [clientLabel]), 200);
      await assertCalendarIndicator(first, true);
      const moved = expect(
        await editAppointment(first, { start: 610 }, "reception"),
        200,
      ).appointment;
      assert.equal(moved.hasTags, true);
      const reassigned = expect(
        await editAppointment(moved, { clientId: otherClient }),
        200,
      ).appointment;
      assert.equal(reassigned.hasTags, false);
      await assertCalendarIndicator(reassigned, false);

      const tagged = expect(
        await editAppointment(reassigned, { tagChanges: delta([visitLabel]) }),
        200,
      ).appointment;
      assert.equal(tagged.hasTags, true);
      assert.doesNotMatch(JSON.stringify(tagged), /Private calendar badge/);
      await assertCalendarIndicator(tagged, true);
      const cleared = expect(
        await editAppointment(
          tagged,
          { tagChanges: delta([], [visitLabel]) },
          "reception",
        ),
        200,
      ).appointment;
      assert.equal(cleared.hasTags, false);

      await createAppointment({ date, start: 720 });
      expect(
        await editAppointment(tagged, { tagChanges: delta([visitLabel]) }),
        409,
      );
      expect(
        await editAppointment(cleared, {
          start: 720,
          tagChanges: delta([visitLabel]),
        }),
        409,
      );
      await assertCalendarIndicator(cleared, false);
      assert.deepEqual(await tagState(otherClient, cleared.id), {
        clientTags: [],
        appointmentTags: [],
      });

      const walkIn = await createAppointment(
        { tagChanges: delta(["Private calendar badge walk-in label"]) },
        "reception",
      );
      assert.equal(walkIn.clientId, null);
      assert.equal(walkIn.hasTags, true);
      assert.doesNotMatch(JSON.stringify(walkIn), /Private calendar badge/);
      await assertCalendarIndicator(walkIn, true);
    },
  );

  await t.test(
    "published additive migration matches the runtime and reapplies",
    async () => {
      assert.deepEqual(await tagState(), {
        clientTags: [],
        appointmentTags: [],
      });
      const client = await makeClient("Fictional migration check client");
      assert.deepEqual(await tagState(client), {
        clientTags: [],
        appointmentTags: [],
      });
      const published = migrationStatements(
        await readFile("migrations/0019_tags.sql", "utf8"),
      );
      assert.deepEqual(
        published,
        TAG_SCHEMA.map((statement) => statement + ";"),
      );
      await db.batch(published.map((statement) => db.prepare(statement)));
      assert.deepEqual(await tagState(), {
        clientTags: [],
        appointmentTags: [],
      });
    },
  );

  await t.test(
    "private endpoints honor signed-out, CSRF and specialist access boundaries",
    async () => {
      const client = await makeClient("Fictional private tag client");
      const appointment = await createAppointment({
        clientId: client,
        tagChanges: {
          client: { add: ["Private client preference"], remove: [] },
          appointment: { add: ["Private appointment reminder"], remove: [] },
        },
      });
      const combined = tagsPath(client, appointment.id);
      for (const path of [combined, suggestionPath("client", "Private")]) {
        expect(await request(path, { role: "signed-out" }), 401);
        expect(await request(path, { role: "therapist" }), 403);
      }
      expect(
        await patchClient(client, ["Unauthorized change"], [], "therapist"),
        403,
      );
      expect(
        await request("/tags/clients/" + client, {
          method: "PATCH",
          body: { add: ["Wrong CSRF"], remove: [] },
          headers: { "x-csrf-token": "invalid" },
        }),
        403,
      );
      expect(
        await editAppointment(
          appointment,
          {
            tagChanges: {
              appointment: { add: ["Unauthorized change"], remove: [] },
            },
          },
          "therapist",
        ),
        403,
      );
      assert.deepEqual(await tagState(client, appointment.id, "reception"), {
        clientTags: ["Private client preference"],
        appointmentTags: ["Private appointment reminder"],
      });
      const therapistAppointments = await calendar(
        appointment.date,
        "therapist",
      );
      assert.equal(therapistAppointments.length, 1);
      assert.doesNotMatch(
        JSON.stringify(therapistAppointments),
        /Private (client preference|appointment reminder)/,
      );
    },
  );

  await t.test(
    "tag keys normalize spelling, suggestions remain distinct by scope and match literally",
    async () => {
      const first = await makeClient("Fictional normalization client");
      const second = await makeClient("Fictional second client");
      const patch = await patchClient(first, [
        "  Cafe\u0301   visit  ",
        "CAFÉ visit",
        "Offer 50%_saved",
        "Offer 50 extra",
      ]);
      assert.deepEqual(expect(patch, 200).tags, [
        "Café visit",
        "Offer 50 extra",
        "Offer 50%_saved",
      ]);
      const sameTag = expect(
        await patchClient(second, ["café visit"], [], "reception"),
        200,
      );
      assert.deepEqual(sameTag.tags, ["Café visit"]);

      const appointment = await createAppointment({
        clientId: first,
        tagChanges: { appointment: { add: ["café VISIT"], remove: [] } },
      });
      assert.deepEqual(await suggestions("client", "FÉ VI", "reception"), [
        "Café visit",
      ]);
      assert.deepEqual(await suggestions("appointment", "FÉ VI"), [
        "café VISIT",
      ]);
      assert.deepEqual(await suggestions("client", "%_"), ["Offer 50%_saved"]);
      assert.deepEqual(await suggestions("appointment", "%_"), []);
      assert.deepEqual(await tagState(second, appointment.id), {
        clientTags: ["Café visit"],
        appointmentTags: ["café VISIT"],
      });
      assert.deepEqual(await tagState(undefined, appointment.id), {
        clientTags: [],
        appointmentTags: ["café VISIT"],
      });
      assert.deepEqual(await tagState(second), {
        clientTags: ["Café visit"],
        appointmentTags: [],
      });
      expect(await request(tagsPath("missing-id")), 404);
      expect(await request(tagsPath(undefined, "missing-id")), 404);

      expect(
        await patchClient(first, ["Do not add"], ["Unknown tag", "Do not add"]),
        400,
      );
      expect(await patchClient(first, [], ["  CAFÉ  VISIT "]), 200);
      assert.deepEqual(await suggestions("client", "FÉ VI"), ["Café visit"]);
      expect(await patchClient(second, [], ["café visit"], "reception"), 200);
      assert.deepEqual(await suggestions("client", "FÉ VI"), []);
      assert.deepEqual(await suggestions("appointment", "FÉ VI"), [
        "café VISIT",
      ]);
    },
  );

  await t.test(
    "distinct-tag cap and validation never partially patch a client",
    async () => {
      const client = await makeClient("Fictional capped client");
      const labels = Array.from(
        { length: 20 },
        (_, i) => "Fictional cap " + String(i).padStart(2, "0"),
      );
      assert.deepEqual(
        expect(await patchClient(client, labels), 200).tags,
        labels,
      );
      expect(await patchClient(client, ["Overflow tag"]), 409);
      expect(
        await patchClient(
          client,
          ["Okay otherwise", "x".repeat(41)],
          [labels[0]],
        ),
        400,
      );
      assert.deepEqual((await tagState(client)).clientTags, labels);
      assert.deepEqual(await suggestions("client", "Overflow tag"), []);
      const updated = expect(
        await patchClient(
          client,
          ["Replacement label"],
          [labels[0]],
          "reception",
        ),
        200,
      );
      assert.deepEqual(updated.tags, [...labels.slice(1), "Replacement label"]);
    },
  );

  await t.test(
    "create/edit scopes are atomic, and a normal move preserves separate tags",
    async () => {
      const first = await makeClient("Fictional first booking client");
      const second = await makeClient("Fictional replacement booking client");
      expect(await patchClient(first, ["Past Preference"]), 200);
      expect(
        await patchClient(second, ["Retain Second", "Remove Second"]),
        200,
      );
      const appointment = await createAppointment(
        {
          clientId: first,
          tagChanges: {
            client: { add: ["Preferred Client"], remove: ["past preference"] },
            appointment: { add: ["Visit Reminder"], remove: [] },
          },
        },
        "reception",
      );
      const moved = expect(
        await editAppointment(appointment, { start: 610 }, "owner"),
        200,
      ).appointment;
      assert.equal(moved.start, 610);
      assert.equal(moved.id, appointment.id);
      assert.deepEqual(await tagState(first, moved.id), {
        clientTags: ["Preferred Client"],
        appointmentTags: ["Visit Reminder"],
      });

      const edited = expect(
        await editAppointment(
          moved,
          {
            clientId: second,
            tagChanges: {
              client: { add: ["Preferred Client"], remove: ["remove second"] },
              appointment: {
                add: ["Changed Visit"],
                remove: ["visit reminder"],
              },
            },
          },
          "reception",
        ),
        200,
      ).appointment;
      assert.equal(edited.clientId, second);
      assert.deepEqual(await tagState(second, edited.id), {
        clientTags: ["Preferred Client", "Retain Second"],
        appointmentTags: ["Changed Visit"],
      });
      assert.deepEqual(await tagState(first), {
        clientTags: ["Preferred Client"],
        appointmentTags: [],
      });
    },
  );

  await t.test(
    "inline clients and Walk-ins keep the correct tag owners",
    async () => {
      const inline = await createAppointment(
        {
          newClient: { name: "Fictional inline tag client" },
          tagChanges: {
            client: { add: ["Inline Profile"], remove: [] },
            appointment: { add: ["Inline Visit"], remove: [] },
          },
        },
        "reception",
      );
      assert.ok(inline.clientId);
      assert.deepEqual(await tagState(inline.clientId, inline.id), {
        clientTags: ["Inline Profile"],
        appointmentTags: ["Inline Visit"],
      });
      const walkIn = await createAppointment({
        tagChanges: { appointment: { add: ["Walk-in Reminder"], remove: [] } },
      });
      assert.equal(walkIn.clientId, null);
      assert.deepEqual(await tagState(undefined, walkIn.id), {
        clientTags: [],
        appointmentTags: ["Walk-in Reminder"],
      });
      const invalid = appointmentInput({
        tagChanges: {
          client: { add: ["Invalid Walk-in"], remove: [] },
          appointment: { add: ["Invalid Walk-in Visit"], remove: [] },
        },
      });
      expect(await write("POST", "/appointments", invalid), 400);
      assert.equal((await calendar(invalid.date)).length, 0);
      assert.deepEqual(await suggestions("client", "Invalid Walk-in"), []);
      assert.deepEqual(await suggestions("appointment", "Invalid Walk-in"), []);
    },
  );

  await t.test(
    "scheduling, stale versions and invalid tags roll back the whole booking write",
    async () => {
      const client = await makeClient("Fictional rollback client");
      const appointment = await createAppointment({
        clientId: client,
        tagChanges: {
          client: { add: ["Original Client Tag"], remove: [] },
          appointment: { add: ["Original Visit Tag"], remove: [] },
        },
      });
      const saved = expect(
        await editAppointment(appointment, { note: "Existing revision" }),
        200,
      ).appointment;
      await createAppointment({ date: saved.date, start: 660 });
      const changes = {
        client: {
          add: ["Rolled Back Client"],
          remove: ["Original Client Tag"],
        },
        appointment: {
          add: ["Rolled Back Visit"],
          remove: ["Original Visit Tag"],
        },
      };
      const conflict = appointmentInput({
        date: saved.date,
        start: 660,
        clientId: client,
        tagChanges: changes,
      });
      expect(await write("POST", "/appointments", conflict), 409);
      const inlineName = "Fictional inline client from failed appointment";
      expect(
        await write("POST", "/appointments", {
          ...conflict,
          clientId: null,
          newClient: { name: inlineName },
        }),
        409,
      );
      assert.deepEqual(
        expect(
          await request("/clients?" + new URLSearchParams({ q: inlineName })),
          200,
        ).clients,
        [],
      );
      expect(
        await editAppointment(saved, { start: 660, tagChanges: changes }),
        409,
      );
      expect(
        await editAppointment(appointment, { start: 720, tagChanges: changes }),
        409,
      );
      expect(
        await editAppointment(saved, {
          start: 720,
          tagChanges: {
            client: changes.client,
            appointment: { add: ["x".repeat(41)], remove: [] },
          },
        }),
        400,
      );

      const bookings = await calendar(saved.date);
      assert.equal(bookings.length, 2);
      assert.deepEqual(
        bookings.find(({ id }) => id === saved.id),
        saved,
      );
      assert.deepEqual(await tagState(client, saved.id), {
        clientTags: ["Original Client Tag"],
        appointmentTags: ["Original Visit Tag"],
      });
      assert.deepEqual(await suggestions("client", "Rolled Back"), []);
      assert.deepEqual(await suggestions("appointment", "Rolled Back"), []);
    },
  );

  await t.test(
    "a database tag-cap conflict restores the calendar and other tag scope",
    async () => {
      const client = await makeClient("Fictional appointment tag-cap client");
      const labels = Array.from(
        { length: 20 },
        (_, i) => "Visit cap " + String(i).padStart(2, "0"),
      );
      const appointment = await createAppointment({
        clientId: client,
        tagChanges: {
          client: { add: ["Original profile label"], remove: [] },
          appointment: { add: labels, remove: [] },
        },
      });
      expect(
        await editAppointment(appointment, {
          start: 615,
          note: "Uncommitted note",
          tagChanges: {
            client: {
              add: ["Uncommitted profile label"],
              remove: ["Original profile label"],
            },
            appointment: { add: ["Uncommitted visit label"], remove: [] },
          },
        }),
        409,
      );
      assert.deepEqual((await calendar(appointment.date))[0], appointment);
      assert.deepEqual(await tagState(client, appointment.id), {
        clientTags: ["Original profile label"],
        appointmentTags: labels,
      });
      assert.deepEqual(await suggestions("client", "Uncommitted"), []);
      assert.deepEqual(await suggestions("appointment", "Uncommitted"), []);
    },
  );
});
