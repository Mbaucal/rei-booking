import test from "node:test";
import assert from "node:assert/strict";
import { answerTo } from "../public/ask-again.js";
import worker from "../src/worker.mjs";

const answer = (status, body = { status }) =>
    new Response(JSON.stringify(body), { status }),
  settle = () => new Promise((done) => setImmediate(done));
// Asks one after another what the list holds: an answer, or an error that is thrown.
function server(...answers) {
  const ask = async () => {
    const next = answers[ask.times++];
    if (next instanceof Error) throw next;
    return next;
  };
  ask.times = 0;
  return ask;
}
const lost = () => new TypeError("Load failed");

test("a page reads again before it says that an answer is missing", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const broken = new Response("<h1>Error 1101</h1>", { status: 500 });
  for (const [missing, next] of [
    [lost(), broken],
    [answer(500), lost()],
    [new Response("cut off", { status: 200 }), answer(503)],
  ]) {
    const ask = server(missing, next, answer(200, { clients: ["Ana"] })),
      result = answerTo(ask, { again: true });
    await settle();
    assert.equal(ask.times, 1);
    t.mock.timers.tick(399);
    await settle();
    assert.equal(ask.times, 1, "Gives the server a moment");
    t.mock.timers.tick(1);
    await settle();
    assert.equal(ask.times, 2);
    t.mock.timers.tick(1500);
    const { response, data } = await result;
    assert.equal(response.status, 200);
    assert.deepEqual(data, { clients: ["Ana"] });
    assert.equal(ask.times, 3);
  }
});

test("after the third time the page tells what is missing", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const thrice = async (...answers) => {
    const ask = server(...answers),
      result = answerTo(ask, { again: true });
    result.catch(() => {});
    for (const pause of [400, 1500, 60000]) {
      await settle();
      t.mock.timers.tick(pause);
    }
    await settle();
    assert.equal(ask.times, 3);
    return result;
  };
  const { response, data } = await thrice(
    answer(500),
    lost(),
    answer(503, { error: "No answer" }),
  );
  assert.equal(response.status, 503);
  assert.deepEqual(data, { error: "No answer" });
  await assert.rejects(thrice(answer(500), answer(500), lost()), /Load failed/);
});

test("nothing that saves is sent twice, and no refusal is asked about again", async () => {
  for (const missing of [answer(500), answer(503)]) {
    const save = server(missing);
    assert.equal((await answerTo(save, {})).response, missing);
    assert.equal(save.times, 1);
  }
  const save = server(lost());
  await assert.rejects(answerTo(save, { again: false }), /Load failed/);
  assert.equal(save.times, 1);
  for (const status of [200, 400, 401, 403, 404, 409, 429]) {
    const read = server(answer(status));
    assert.equal(
      (await answerTo(read, { again: true })).response.status,
      status,
    );
    assert.equal(read.times, 1, `${status} is an answer`);
  }
  const left = server(new DOMException("The page left", "AbortError"));
  await assert.rejects(answerTo(left, { again: true }), /The page left/);
  assert.equal(left.times, 1);
});

test("nobody asks again for an account that has signed out meanwhile", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let signedIn = true;
  const ask = server(answer(500)),
    result = answerTo(ask, { again: true, wanted: () => signedIn });
  await settle();
  signedIn = false;
  t.mock.timers.tick(400);
  assert.deepEqual(await result, {});
  assert.equal(ask.times, 1);
});

const origin = "https://missing-answers.example",
  failing = {
    prepare() {
      throw new Error(
        `D1_ERROR: lost "Fictional Jelena" and 'O. Fictional' at 0641234567`,
      );
    },
  },
  send = (method, path) =>
    worker.fetch(
      new Request(origin + path, {
        method,
        headers: {
          origin,
          cookie: `__Host-rei_session=${"s".repeat(43)}`,
          "content-type": "application/json",
        },
        body:
          method === "GET"
            ? undefined
            : JSON.stringify({ email: "a@example.test", password: "Secret" }),
      }),
      { APP_ENV: "test", APP_ORIGIN: origin, DB: failing },
    );

test("a failure of the server says what to do, and its cause is noted without names", async (t) => {
  const noted = t.mock.method(console, "error", () => {});
  const person = "3f2b8c1e-5a77-4d10-9c3e-0641234567ab";
  for (const [method, path, kept, message] of [
    ["GET", "/api/session", "/api/session", /^Rei Booking could not answer\./],
    [
      "GET",
      "/api/clients?q=Fictional%20Jelena",
      "/api/clients",
      /^Rei Booking could not answer\./,
    ],
    ["POST", "/api/login", "/api/login", /^Rei Booking could not answer\./],
    [
      "PUT",
      `/api/appointments/${person}`,
      "/api/appointments/…",
      /Check whether it went through before you try again\.$/,
    ],
  ]) {
    noted.mock.resetCalls();
    const response = await send(method, path),
      { error } = await response.json();
    assert.equal(response.status, 500, path);
    assert.match(error, message);
    assert.equal(noted.mock.callCount(), 1, path);
    const [note] = noted.mock.calls[0].arguments;
    assert.equal(note.method, method);
    assert.equal(note.path, kept);
    assert.equal(note.reason, "Error: D1_ERROR: lost … and … at …");
    assert.ok(note.at.length > 1 && note.at.length <= 6);
    assert.doesNotMatch(
      JSON.stringify(note),
      /Jelena|Fictional|0641|3f2b|Secret|example\.test|sss/,
    );
  }
});

test("a refusal is no failure and leaves no note", async (t) => {
  const noted = t.mock.method(console, "error", () => {});
  for (const [path, status] of [
    ["/api/health", 200],
    ["/api/nothing-here", 401],
  ]) {
    const response = await worker.fetch(new Request(origin + path), {
      APP_ENV: "test",
      APP_ORIGIN: origin,
      DB: failing,
    });
    assert.equal(response.status, status, path);
  }
  assert.equal(noted.mock.callCount(), 0);
});
