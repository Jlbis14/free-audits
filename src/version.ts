// The engine version stored on every run: the git commit it was built from (brief P0.6).
// Set at build time with --define:__ENGINE_VERSION__='"<sha>"', or with the ENGINE_VERSION variable.
declare const __ENGINE_VERSION__: string | undefined;

export function engineVersion(env?: { ENGINE_VERSION?: string }): string {
  const built = typeof __ENGINE_VERSION__ === 'undefined' ? '' : __ENGINE_VERSION__;
  return built || env?.ENGINE_VERSION || 'dev';
}
