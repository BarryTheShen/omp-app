/**
 * The program of a chat whose harness runs what is typed after `!`: a command that ends once it is stopped. Where its models
 * are read, nobody answers.
 */
import { runProgram } from "../chat-program/program";

void runProgram({ harness: "shell", version: "1", features: ["typed"] }, () => {
  let stop: (() => void) | undefined;
  const stopIt = async () => {
    stop?.();
    return {};
  };
  return {
    state: () => ({}),
    answer: async () => undefined,
    leave: async () => {},
    aside: async () => "",
    methods: {
      bash: () =>
        new Promise((ended) => {
          stop = () =>
            ended({ output: "", exitCode: undefined, cancelled: true, truncated: false });
        }),
      abort_bash: stopIt,
      get_model_menu: () => new Promise(() => undefined),
    },
    outsideTheOrder: ["bash", "abort_bash"],
    close: async () => void (await stopIt()),
  };
});
