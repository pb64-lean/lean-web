export default function createHost(scope: { defer(cleanup: () => void): unknown }) {
  scope.defer(() => { document.body.dataset.hostDisposed = "true"; });
  return {
    extensions: new Map([
      ["fixture.documentTitle", (_payload: string) => JSON.stringify(document.title)],
    ]),
  };
}
