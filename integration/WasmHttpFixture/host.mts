export default function createHost() {
  return {
    browserOptions: {
      fetchAuthenticator: ({ permission }: { permission: string }) => permission === "never"
        ? new Promise<readonly (readonly [string, string])[]>(() => {})
        : [["Authorization", `Bearer ${permission}`]] as const,
    },
  };
}
