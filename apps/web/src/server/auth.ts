/** Placeholder until Auth.js is wired in: no sessions yet, so signed-in calls get a 401. */
export async function sessionUserId(_req: Request): Promise<string | null> {
  return null;
}
