import sharp from "sharp";

/**
 * A GROUP CONVERSATION'S AVATAR: THE APP'S `GroupAvatar`, AS ONE PNG (OSO-949)
 *
 * `mobile/src/dm/Avatar.tsx#GroupAvatar` drew two faces: the second title
 * person top-right, the first bottom-left over it, each 0.68 of the box, the
 * front one inside a 2 px ring (at a 52 px row) in the screen's background
 * colour. A push notification, an email and a native notification extension
 * cannot run that component, so the server draws it — and the ring becomes a
 * TRANSPARENT gap cut out of the back face, since the server cannot know the
 * background it will be shown on.
 *
 * The result is NOT a circle: the faces reach the box's corners, so a client
 * shows it as is (`isGroupAvatarUrl`), where a single avatar is rounded.
 */
export async function groupAvatarPng(
  front: Buffer,
  back: Buffer,
  size: number,
): Promise<Buffer> {
  const inner = Math.round(size * 0.68);
  const gap = (size * 2) / 52;
  const r = inner / 2;
  const round = (face: Buffer) =>
    sharp(face).resize(inner, inner, { fit: "cover" }).png().toBuffer();
  const [frontPng, backPng] = await Promise.all([round(front), round(back)]);
  // The front face's ring box sits in the bottom-left corner, as the app's
  // ringed <View> does; the face is centred inside it.
  const fx = r + gap;
  const fy = size - r - gap;
  const bx = size - r;
  const by = r;
  const href = (png: Buffer) => `data:image/png;base64,${png.toString("base64")}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <defs>
    <clipPath id="b"><circle cx="${bx}" cy="${by}" r="${r}"/></clipPath>
    <clipPath id="f"><circle cx="${fx}" cy="${fy}" r="${r}"/></clipPath>
    <mask id="gap" maskUnits="userSpaceOnUse" x="0" y="0" width="${size}" height="${size}">
      <rect width="${size}" height="${size}" fill="#fff"/>
      <circle cx="${fx}" cy="${fy}" r="${r + gap}" fill="#000"/>
    </mask>
  </defs>
  <g mask="url(#gap)">
    <image x="${bx - r}" y="0" width="${inner}" height="${inner}" href="${href(backPng)}" clip-path="url(#b)"/>
  </g>
  <image x="${fx - r}" y="${fy - r}" width="${inner}" height="${inner}" href="${href(frontPng)}" clip-path="url(#f)"/>
</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}
