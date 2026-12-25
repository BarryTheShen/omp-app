import { Component, type ComponentType, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { reloadKeepingChat } from "./reloadKeepsChat";

interface BoundaryProps {
  readonly children: ReactNode;
  /** A page over the app (Settings): its words show over the app too, and Close takes them away. */
  readonly onClose?: () => void;
  /** All of the app: only loading it again is left. */
  readonly whole?: boolean;
}

/**
 * Around each part of the app: one that fails to draw, or whose script did not load, says so in its own place, and the
 * chats beside it go on. Without one React takes the whole app off the page: a PDF opened on a dead line left it white,
 * with every chat, box and recording gone (until 2026-12-24). React reports what failed to the console, and that goes
 * to the app's debug log.
 */
export class Boundary extends Component<BoundaryProps, { readonly failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { readonly failed: boolean } {
    return { failed: true };
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    const { onClose, whole = false } = this.props;
    const words = (
      <div
        role="alert"
        className="flex flex-col items-center justify-center gap-3 p-4 text-center text-sm text-t2"
      >
        <p>{whole ? "The app could not be shown." : "This part could not be shown."}</p>
        <div className="flex flex-wrap justify-center gap-2">
          {!whole && (
            <Button size="sm" onClick={() => this.setState({ failed: false })}>
              Try again
            </Button>
          )}
          <Button size="sm" variant={whole ? "default" : "secondary"} onClick={reloadKeepingChat}>
            Reload the app
          </Button>
          {onClose !== undefined && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                onClose();
                this.setState({ failed: false });
              }}
            >
              Close
            </Button>
          )}
        </div>
      </div>
    );
    if (onClose === undefined) return <div className="grid h-full place-items-center">{words}</div>;
    return (
      <div className="fixed inset-x-4 top-1/3 z-50 mx-auto max-w-sm rounded-lg border border-l2 bg-panel shadow-lg">
        {words}
      </div>
    );
  }
}

/** A part drawn within a boundary of its own. */
export function bounded<P extends object>(Part: ComponentType<P>): (props: P) => ReactNode {
  return (props) => (
    <Boundary>
      <Part {...props} />
    </Boundary>
  );
}
