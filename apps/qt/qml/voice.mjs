// Voice input's state and elapsed-time wording, shared by the recording bar and its tests.
export function clock(ms) {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function status(phase, unsent) {
  if (phase === "starting") return "Starting the microphone…";
  if (phase === "sending")
    return unsent > 0
      ? `Sending the last ${unsent === 1 ? "part" : `${unsent} parts`}… they are saved on this device`
      : "Writing out the last part…";
  if (phase === "recording") return "Listening… the text comes in as you pause.";
  if (phase === "error") return "The microphone could not start.";
  return "";
}

export function canFinish(phase) {
  return phase === "recording" || phase === "review";
}

export function byteLength(base64) {
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return (base64.length / 4) * 3 - padding;
}

/** How long a recording's WAV file is, in ms: 16,000 samples of two bytes a second, after its 44 bytes of head. */
export function wavLength(base64) {
  return Math.max(0, byteLength(base64) - 44) / 32;
}

/**
 * What a start does with what the app kept as it ended (`{ jobs, now }`, `Recording.qml`): the parts to send, those
 * whose file is still here (`sound`: its base64), the one being recorded among them, and the recording whose text goes
 * into its box, if it is one for the recorder. One of a chat that was not begun has no box: it is in Recent recordings.
 */
export function takenUp(kept, sound) {
  const jobs = kept.jobs.filter((job) => job.url === undefined || sound(job.url) !== "");
  const now = kept.now;
  if (now === null) return { jobs, recording: null };
  let index = now.index;
  if (now.url !== "" && wavLength(sound(now.url)) >= 300) {
    jobs.push({ recording: now.recording, startedAt: now.startedAt, index, url: now.url });
    index += 1;
  }
  if (index === 0) return { jobs, recording: null };
  if (!now.over) jobs.push({ recording: now.recording, count: index });
  return { jobs, recording: now.cancelled || now.place === "" ? null : Object.assign({}, now, { index }) };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * When a recording started, as the web's list shows it ("Dec 6, 1:14 AM", local time). Qt's JavaScript has no Intl
 * options, and its own toLocaleString() read "Sunday, 6 December 2026 07:14:25 UTC+00:00:01" (live test, 2026-12-10).
 */
export function recordedAt(ms) {
  const at = new Date(ms);
  const hours = at.getHours();
  const minutes = String(at.getMinutes()).padStart(2, "0");
  return `${MONTHS[at.getMonth()]} ${at.getDate()}, ${hours % 12 === 0 ? 12 : hours % 12}:${minutes} ${hours < 12 ? "AM" : "PM"}`;
}

export function recordingLength(ms) {
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

export function microphoneError(message) {
  const detail = String(message);
  const lower = detail.toLowerCase();
  if (lower.includes("permission") || lower.includes("not allowed") || lower.includes("denied"))
    return "The microphone is blocked for this app. Allow it in the browser's settings for this site.";
  if (
    lower.includes("no microphone") ||
    lower.includes("no audio input") ||
    lower.includes("not found")
  )
    return "No microphone was found.";
  if (lower.includes("busy") || lower.includes("in use"))
    return "Another app is using the microphone.";
  return `The microphone could not start: ${detail}`;
}
