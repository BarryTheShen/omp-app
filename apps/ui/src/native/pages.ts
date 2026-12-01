/**
 * What a refusal of the server's build means for the person (#112). Only an app too old for the pages (`OmpPages.swift`'s
 * native level) or a build that would not start in it calls for a new .ipa; anything else (a file that did not arrive,
 * the server restarting for a release) is tried again at the next look, without a word.
 */
export function pagesRefusal(reason: string): "newer-app" | "did-not-start" | "download" {
  if (/need a newer iPhone app/i.test(reason)) return "newer-app";
  if (/did not start/i.test(reason)) return "did-not-start";
  return "download";
}
