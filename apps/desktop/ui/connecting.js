// Names the computer on connecting.html, the page a window shows while the app loads from a server on another computer.
// The window passes it as `?host=` (see `connecting_page` in src-tauri/src/server.rs); the token is never part of it. A
// separate file inside one function, as remote-error.js is, for the same reasons.
(() => {
  const host = new URLSearchParams(location.search).get("host");
  if (host) document.getElementById("host").textContent = host;
})();
