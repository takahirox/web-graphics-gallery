// Only automated software-adapter runs opt in to Chromium's test configuration.
export const launchOptions = {
  args: ['--enable-unsafe-webgpu', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
};
