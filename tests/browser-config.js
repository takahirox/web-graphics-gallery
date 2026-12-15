// Only automated software-adapter runs opt in to Chromium's test configuration.
export const launchOptions = {
  args: [
    '--enable-unsafe-webgpu',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    // Linux headless Chromium needs Vulkan backing for shared WebGPU canvas images.
    ...(process.platform === 'linux'
      ? ['--enable-features=Vulkan', '--use-vulkan=swiftshader']
      : []),
  ],
};
