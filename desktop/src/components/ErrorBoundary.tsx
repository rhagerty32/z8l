import { Component, type ErrorInfo, type ReactNode } from "react";
import { desktopAPI } from "../desktopApi";
import { captureAnalyticsException } from "../lib/posthog";

type Props = { children: ReactNode; /** Compact inline fallback for one view/plugin, not the whole window. */ label?: string };
type State = { error: Error | null };

function errorText(error: Error) {
  const parts = [`${error.name}: ${error.message}`];
  if (error.stack) parts.push(error.stack);
  return parts.join("\n\n");
}

function CrashScreen({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const details = errorText(error);

  return (
    <div className="crash-screen" role="alert">
      <div className="crash-card">
        <p className="crash-kicker">Something broke</p>
        <h1>The app hit an error and stopped rendering.</h1>
        <p className="crash-lead">
          Mail is still on disk. Retry the last screen, or reload if it keeps happening.
        </p>
        <pre className="crash-message">{error.message || error.name}</pre>
        <div className="crash-actions">
          <button type="button" className="crash-btn crash-btn-primary" onClick={onRetry}>
            Try again
          </button>
          <button type="button" className="crash-btn" onClick={() => window.location.reload()}>
            Reload
          </button>
          <button
            type="button"
            className="crash-btn"
            onClick={() => void navigator.clipboard.writeText(details)}
          >
            Copy details
          </button>
        </div>
        <details className="crash-details">
          <summary>Technical details</summary>
          <pre>{details}</pre>
        </details>
      </div>
    </div>
  );
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("App crashed", error, info.componentStack);
    // Opt-in crash reporting: main scrubs and queues this only if the user
    // turned it on. The component stack is deliberately not sent.
    try {
      desktopAPI()?.reportRendererError?.({
        name: error.name,
        message: error.message,
        stack: error.stack ?? null,
        source: this.props.label ?? "App",
      });
    } catch {
      /* reporting must never break the fallback UI */
    }
    try {
      captureAnalyticsException(error, { source: this.props.label ?? "App" });
    } catch {
      /* analytics must never break the fallback UI */
    }
  }

  private retry = () => {
    this.setState({ error: null });
  };

  render() {
    if (this.state.error) {
      if (this.props.label) {
        return (
          <div className="view-crash" role="alert">
            <p>{this.props.label} hit an error.</p>
            <button type="button" className="crash-btn" onClick={this.retry}>
              Try again
            </button>
          </div>
        );
      }
      return <CrashScreen error={this.state.error} onRetry={this.retry} />;
    }
    return this.props.children;
  }
}
