import { registerRootComponent } from "expo";

// Errors and crashes are recorded and reported first of all, so nothing that fails while the app starts goes unseen.
import "./src/diagnostics";
// The background check's task is defined before anything else runs: iOS may start the app for it alone.
import "./src/backgroundCheck";
// The theme kept on the phone, in place before any screen makes its styles.
import "./src/themeBoot";
// Unsent texts are kept in the phone's files (the web app keeps them in IndexedDB), named before any chat opens.
import "./src/draftFiles";
import App from "./App";

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);

// Debugging only, never to be landed: JavaScript is busy more than half of the time, as while a long reply comes in.
setInterval(() => {
  for (const end = performance.now() + 110; performance.now() < end; );
}, 200);
