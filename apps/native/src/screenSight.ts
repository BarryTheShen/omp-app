import { type ParamListBase, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useEffect, useState } from "react";
import { Sight } from "./sight";

/**
 * The sight of a screen of the app: not while another one covers it, from the moment that one starts to slide over it
 * until it starts to slide back, a finger's slide too: what shows under the finger is the newest.
 */
export function useScreenSight(): Sight {
  const navigation = useNavigation<NativeStackNavigationProp<ParamListBase>>();
  const [sight] = useState(() => {
    const made = new Sight();
    // (A page put back under others, as when a link opens two at once.)
    made.hide("covered", !navigation.isFocused());
    return made;
  });
  useEffect(() => {
    const covers = ({ data }: { readonly data: { readonly closing: boolean } }) => {
      // (iOS says the same of a chat under a full-screen sheet of its own: that one is still in front here.)
      if (!data.closing) sight.hide("covered", false);
      else if (!navigation.isFocused()) sight.hide("covered", true);
    };
    const stops = [
      navigation.addListener("transitionStart", covers),
      navigation.addListener("transitionEnd", ({ data }) => {
        if (data.closing) covers({ data });
      }),
      navigation.addListener("focus", () => sight.hide("covered", false)),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, [navigation, sight]);
  return sight;
}
