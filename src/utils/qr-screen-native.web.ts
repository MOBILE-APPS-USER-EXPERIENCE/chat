export async function keepQrScreenAwake(): Promise<() => Promise<void>> {
  return async () => {
    // Keep-awake and brightness are native-only.
  };
}
