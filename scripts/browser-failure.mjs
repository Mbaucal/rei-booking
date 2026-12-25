// A failed browser scenario goes to the log. On GitHub it is also an annotation,
// which names the scenario and the reason on the check itself.
const escape = (text) =>
  text.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");

export function reportFailure(scenario, error) {
  const detail = String(error?.stack || error);
  console.error(`FAIL ${scenario}\n${detail}`);
  if (process.env.GITHUB_ACTIONS)
    console.log(
      `::error title=${escape(scenario).replace(/:/g, "%3A").replace(/,/g, "%2C")}::${escape(detail)}`,
    );
}
