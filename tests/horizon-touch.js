// Independent CDP contacts. Reuse a touch identifier across steering taps.
export async function fingers(page) {
  const cdp = await page.context().newCDPSession(page);
  return async (type, ...points) => {
    const touchPoints = await page.evaluate(
      (points) =>
        points.map(([id, bit, dx = 0, dy = 0]) => {
          const { x, y, width, height } = document
            .querySelector('[data-bit="' + bit + '"]')
            .getBoundingClientRect();
          return { id, x: x + width / 2 + dx, y: y + height / 2 + dy };
        }),
      points,
    );
    await cdp.send('Input.dispatchTouchEvent', { type: 'touch' + type, touchPoints });
    if (type === 'Move') await page.evaluate(() => present());
  };
}
