import { ImageResponse } from "next/og";
import m from "@/lib/i18n/messages/about";
import { loadFont, publicFileDataUri } from "@/lib/api/og-image";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function Image() {
  // Danish whoever asks: link previews are (docs/i18n/README.md).
  const t = m.da;
  const faviconDataUrl = publicFileDataUri("favicon.png", "image/png");
  const fontNeureal = loadFont("neureal-regular.woff");

  const fonts: { name: string; data: ArrayBuffer; weight: 400; style: "normal" }[] = [];
  if (fontNeureal)
    fonts.push({ name: "Neureal", data: fontNeureal, weight: 400, style: "normal" });
  // Neureal is not in the public repo (its licence does not allow it); our
  // builds fetch it (scripts/fetch-private-fonts.sh). Without it: Inter.
  const fontInter = fontNeureal ? null : loadFont("inter-400.woff");
  if (fontInter) fonts.push({ name: "Inter", data: fontInter, weight: 400, style: "normal" });

  return new ImageResponse(
    <div
      style={{
        display: "flex",
        width: 1200,
        height: 630,
        backgroundColor: "#f3f4f6",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
        }}
      >
        {faviconDataUrl && (
          <img
            src={faviconDataUrl}
            style={{ width: 96, height: 96, marginBottom: 28 }}
            alt=""
          />
        )}
        <div
          style={{
            display: "flex",
            fontSize: 160,
            fontFamily: fontNeureal ? "Neureal, sans-serif" : "Inter, sans-serif",
            color: "#7b59fe",
            letterSpacing: "-4px",
            lineHeight: 1,
          }}
        >
          Theta{/* i18n-ignore: the product name */}
        </div>
        <div
          style={{
            display: "flex",
            fontSize: 30,
            color: "#9ca3af",
            marginTop: 20,
          }}
        >
          {t.tagline}
        </div>
      </div>
    </div>,
    { ...size, fonts }
  );
}
