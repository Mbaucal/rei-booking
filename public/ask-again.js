// An answer can get lost on the way, and the database can fail to give one. Reading
// again does no harm, so the page asks a second and a third time by itself before it
// tells anybody. What saves something is sent only once: it may be saved already,
// with only the answer missing.
const PAUSES = [400, 1500];
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/**
 * The pause before a typed search is sent. Each one reads every client on the
 * server, so a name is looked for once and not again after every letter.
 */
export const typingPause = () => wait(250);

/**
 * The response of the server and what it says. `ask` sends the request, `wanted`
 * tells whether anybody still needs the answer.
 */
export async function answerTo(ask, { again = false, wanted = () => true }) {
  for (const pause of again ? [...PAUSES, null] : [null]) {
    try {
      const response = await ask(),
        data = await response.json();
      if (response.status < 500 || pause === null) return { response, data };
    } catch (error) {
      if (pause === null || error.name === "AbortError") throw error;
    }
    await wait(pause);
    if (!wanted()) return {};
  }
}
