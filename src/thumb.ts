/** Draw a picture whole in a square canvas, now or when it has loaded. `get` answers with what is cached and calls back later. */
export function drawThumb(canvas: HTMLCanvasElement, get: (ready: () => void) => CanvasImageSource | null): void {
 const draw = () => {
  if (!canvas.isConnected) return;
  const source = get(draw), context = canvas.getContext('2d'), size = canvas.width;
  if (!source || !context) return;
  const {width, height} = source as {width: number; height: number}, scale = size / Math.max(width, height, 1);
  context.clearRect(0, 0, size, size); context.drawImage(source, (size - width * scale) / 2, (size - height * scale) / 2, width * scale, height * scale);
 };
 draw();
}
