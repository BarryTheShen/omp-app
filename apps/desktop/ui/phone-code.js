// The code that adds a phone to this computer. The app gives it to this window alone, before the page loads
// (`window.phoneCode`, access.rs): `rows`, each a row of its squares as 0 and 1, and `until`, when it ends.
let ends;

/** Draws the code; access.rs calls it again for one that takes its place. */
function drawPhoneCode() {
  const { rows, until } = window.phoneCode ?? { rows: [], until: "" };
  const code = document.getElementById("code");
  const words = document.getElementById("until");
  code.setAttribute("viewBox", `0 0 ${rows.length} ${rows.length}`);
  const squares = rows.flatMap((row, y) =>
    [...row].flatMap((square, x) => (square === "1" ? [`M${x} ${y}h1v1h-1z`] : [])),
  );
  code.querySelector("path").setAttribute("d", squares.join(""));
  code.style.visibility = "visible";
  const end = new Date(until);
  const clock = end.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  words.textContent = `The code works once, until ${clock}.`;
  clearTimeout(ends);
  ends = setTimeout(() => {
    code.style.visibility = "hidden";
    words.textContent =
      "The code has expired. Select Add iPhone or iPad… in Agent access to get a new one.";
  }, end - Date.now());
}

drawPhoneCode();
