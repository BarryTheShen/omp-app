/**
 * Settings → App → Look on the phone: the theme it shows, which is the one the look every device shares picks (light or
 * dark by the system when the look follows it), and where it is changed. The phone takes a new one on its next return
 * to the front (`useThemeSync`).
 */
import { Text } from "react-native";
import { THEMES } from "../../../../ui/src/theme/themes";
import { kit } from "../../dashboard/kit";
import { shownThemeId } from "../../themeBoot";
import { Section } from "../../UsageTab";

export function LookPart() {
  const shown = THEMES.find((theme) => theme.id === shownThemeId);
  return (
    <Section title="Look">
      <Text style={kit.text}>
        {shown === undefined ? "The app's first look" : `Theme: ${shown.name}`}
      </Text>
      <Text style={kit.muted}>
        The theme of the look every device shares, set in the web or desktop app (Settings → App →
        Look, on Every device); light or dark follows the iPhone when the look does. A change shows
        here the next time the app comes back to the front.
      </Text>
    </Section>
  );
}
