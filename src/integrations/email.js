// Simulated email. No email is sent. The website shows the message on the page instead, so the demo works
// without an email company. With a real one, only this file and the page auth/register_code.html change.

/** The email with the code for a new account. */
export function codeMessage(to, code, minutes) {
  return { to, from: "ChargeSpot", subject: "Your ChargeSpot code", code,
    code_spaced: `${code.slice(0, 3)} ${code.slice(3)}`, // easier to read
    text: `Enter this code to create your account. It works for ${minutes} minutes.` };
}
