/** Runs git inside the checkout being checked. */
export type RunGit = (args: string[]) => { ok: boolean; stdout: string };

/** Does the remote commit bring anything this checkout lacks? */
export function isUpdateAvailable(runGit: RunGit, remoteCommit: string): boolean {
  // --is-ancestor also fails for a commit this checkout has never fetched, which is an update too.
  return !runGit(["merge-base", "--is-ancestor", remoteCommit, "HEAD"]).ok;
}
