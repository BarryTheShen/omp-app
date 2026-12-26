import { realTest } from "./real-omp";
import { definePlaces } from "./v2-places-checks";

/**
 * Back and forward between the places in WebKit, the engine of an iPhone, an iPad and the desktop window. No service
 * worker: with one, Settings' Notifications asks Linux WebKit for its push subscription, which stops the page for good
 * (`v2-ipad-webkit.spec.ts`).
 */
realTest.use({ browserName: "webkit", channel: "", serviceWorkers: "block" });
definePlaces("WebKit");
