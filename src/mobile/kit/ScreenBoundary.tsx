/** A screen that broke keeps its bar and Back, says so in words, and can be tried again. */
import { Component, type ReactNode } from 'react';
import { Screen } from './Screen';
import { Empty } from './Empty';

export class ScreenBoundary extends Component<{ resetKey: string; children: ReactNode }, { failed: boolean; key: string }> {
  state = { failed: false, key: this.props.resetKey };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: { resetKey: string }, state: { failed: boolean; key: string }) {
    return props.resetKey === state.key ? null : { failed: false, key: props.resetKey };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <Screen title="">
        <Empty title="This screen ran into a problem" body="Your data is safe." action={{ label: 'Try again', onPress: () => this.setState({ failed: false }) }} />
      </Screen>
    );
  }
}
