/** Phone photos are often larger than the upload limit, so make them smaller in the browser first. */
export async function shrinkPhoto(file: File, longest = 1600): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => reject(new Error("This picture could not be read. Use a JPG, PNG or WebP file.")); i.src = url; });
    if (Math.min(image.naturalWidth, image.naturalHeight) < 200) throw new Error("Choose a picture at least 200 pixels wide and high.");
    const scale = Math.min(1, longest / Math.max(image.naturalWidth, image.naturalHeight)), canvas = document.createElement("canvas");
    canvas.width = Math.round(image.naturalWidth * scale); canvas.height = Math.round(image.naturalHeight * scale);
    const context = canvas.getContext("2d")!; context.fillStyle = "#fff"; context.fillRect(0, 0, canvas.width, canvas.height); context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.86);
  } finally { URL.revokeObjectURL(url); }
}
