export default function createHost(scope: { defer(cleanup: () => void): unknown }) {
  scope.defer(() => { document.body.dataset.hostDisposed = "true"; });
  return {
    subscriptions: new Map([
      ["fixture.push", (_payload: string, context: {emit(payload: unknown): void}) => {
        let count = 0;
        const emit = () => context.emit(++count);
        document.addEventListener("fixture-push", emit);
        emit();
        return () => {
          document.removeEventListener("fixture-push", emit);
          document.body.dataset.pushDisposed = "true";
        };
      }],
    ]),
    extensions: new Map([
      ["fixture.documentTitle", (_payload: string) => JSON.stringify(document.title)],
    ]),
  };
}
