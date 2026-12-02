import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";

/** Shows the error instead of a blank window if something in the UI throws. */
class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div style={{ padding: 24, color: "#f87171", fontFamily: "monospace", whiteSpace: "pre-wrap" }}>
        <h3>Something went wrong. Your saved files are safe; unsaved edits in this window may be lost.</h3>
        {String(this.state.error.stack ?? this.state.error)}
        <p>
          <button onClick={() => this.setState({ error: null })}>Try to continue</button>
        </p>
      </div>
    );
  }
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
