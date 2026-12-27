import type { ReactNode } from "react";
import { Component } from "react";

/** Without this, an error while drawing would leave an empty page. */
export class ErrorScreen extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="message" role="alert">
        <h1>This page stopped working</h1>
        <p>The match is still going on. Load the page again to get back to it.</p>
        <button type="button" onClick={() => window.location.reload()}>Load again</button>
      </main>
    );
  }
}