/** Draw a picture whole in a square canvas, now or when it has loaded. `get` answers with what is cached and calls back later. `over` draws on it. */
export function drawThumb(canvas: HTMLCanvasElement, get: (ready: () => void) => CanvasImageSource | null, over?: (context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number) => void): void {
 const draw = () => {
  if (!canvas.isConnected) return;
  const source = get(draw), context = canvas.getContext('2d'), size = canvas.width;
  if (!source || !context) return;
  const {width, height} = source as {width: number; height: number}, scale = size / Math.max(width, height, 1);
  const x = (size - width * scale) / 2, y = (size - height * scale) / 2;
  context.clearRect(0, 0, size, size); context.drawImage(source, x, y, width * scale, height * scale); over?.(context, x, y, width * scale, height * scale);
 };
 draw();
}
