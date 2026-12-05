import { forwardRef, type AnchorHTMLAttributes, type ButtonHTMLAttributes, type ReactNode, type Ref } from "react";
import { cancelFlowUrl, type CancelTarget, type Outcome } from "./embed";
import { useOpenRetain } from "./use-openretain";

interface Common extends CancelTarget {
  /** The address of your OpenRetain, e.g. https://retain.example.com */
  url: string;
  /** The workspace's public id, ws_… (Install page). */
  workspace: string;
  /** Called when the modal closes, with how the flow ended ("saved", "canceled" or "close"). */
  onClose?: (outcome: Outcome) => void;
  /** Where the customer cancels when OpenRetain does not answer within timeoutMs (your Stripe customer portal link). */
  fallbackUrl?: string;
  /** How long to wait for OpenRetain before the fallback, in ms (default 8000). */
  timeoutMs?: number;
  children?: ReactNode;
}

export type CancelButtonProps =
  | (Common & { mode?: "modal" } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "type">)
  | (Common & { mode: "page" } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href">);

/**
 * A cancel button that opens your OpenRetain cancel flow. Style it like any button (className, style); it renders no
 * styles of its own.
 *
 * - mode "modal" (default): a <button> that opens the flow in a modal over your page and calls onClose afterwards.
 * - mode "page": a plain link to the hosted cancel page, which works without JavaScript.
 */
export const CancelButton = forwardRef<HTMLButtonElement | HTMLAnchorElement, CancelButtonProps>(function CancelButton(props, ref) {
  if (props.mode === "page") {
    const { url, workspace, customer, hash, subscription, locale, onClose: _onClose, mode: _mode, fallbackUrl: _f, timeoutMs: _t, children, ...rest } = props;
    void _onClose;
    void _mode;
    void _f;
    void _t;
    return (
      <a ref={ref as Ref<HTMLAnchorElement>} {...rest} href={cancelFlowUrl({ url, workspace }, { customer, hash, subscription, locale })}>
        {children ?? "Cancel subscription"}
      </a>
    );
  }
  return <ModalButton {...props} ref={ref as Ref<HTMLButtonElement>} />;
});

const ModalButton = forwardRef<HTMLButtonElement, Common & { mode?: "modal" } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "type">>(function ModalButton(props, ref) {
  const { url, workspace, customer, hash, subscription, locale, onClose, mode: _mode, fallbackUrl, timeoutMs, children, disabled, ...rest } = props;
  void _mode;
  const { open, opening } = useOpenRetain({ url, workspace, onClose, fallbackUrl, timeoutMs });
  return (
    <button ref={ref} type="button" {...rest} disabled={disabled} aria-busy={opening || undefined} onClick={() => void open({ customer, hash, subscription, locale })}>
      {children ?? "Cancel subscription"}
    </button>
  );
});
