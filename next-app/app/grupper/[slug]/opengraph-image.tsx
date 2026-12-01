import { ImageResponse } from "next/og";
import type { Group } from "@theta/api-client";
import { memberCountLabel } from "@/lib/counts";
import { translate } from "@/lib/i18n/core";
import m from "@/lib/i18n/messages/groups";
import { thetaServerApi } from "@/lib/api/theta-server";
import { cookedToPlainText } from "@/lib/processCooked";
import { backendImageDataUri, loadFont } from "@/lib/api/og-image";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const BASE_URL =
  process.env.NEXT_PUBLIC_BASE_URL ?? "https://app.theta.dk";

export default async function Image({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  // Danish whoever asks: link previews are (docs/i18n/README.md).
  const locale = "da";
  const t = translate(m, locale);

  const fontRegular = loadFont("inter-400.woff");
  const fontBold = loadFont("inter-700.woff");

  const fonts: {
    name: string;
    data: ArrayBuffer;
    weight: 400 | 700;
    style: "normal";
  }[] = [];
  if (fontRegular)
    fonts.push({ name: "Inter", data: fontRegular, weight: 400, style: "normal" });
  if (fontBold)
    fonts.push({ name: "Inter", data: fontBold, weight: 700, style: "normal" });
  const fontFamily = fonts.length > 0 ? "Inter" : "sans-serif";

  /**
   * Through the generated client (§5.4), not a hand-written `fetch` against
   * `/theta/*`. A 404 — a deleted group, one that never existed — falls
   * through to the generic Theta card (D7). A Skjult group draws its card like
   * a private one (OSO-932): its shell opens for anybody holding the link.
   */
  let group: Group | null = null;
  try {
    const api = await thetaServerApi();
    group = await api.group(slug);
  } catch {}

  const name = group?.name ?? "Theta";
  const initial = name[0]?.toUpperCase() ?? "T";

  // The text of the rendered markdown (OSO-1226), entities decoded.
  const description = cookedToPlainText(group?.descriptionHtml ?? "").slice(0, 150);

  const memberCount = group?.memberCount ?? null;

  let coverUrl = group?.coverImageUrl ?? null;
  if (coverUrl && coverUrl.startsWith("/")) {
    coverUrl = await backendImageDataUri(coverUrl);
  }

  const privacyLabel =
    group?.privacyLevel === "public_group"
      ? t.privacyPublic
      : group?.privacyLevel === "private_group"
      ? t.privacyPrivate
      : group?.privacyLevel === "secret_group"
      ? t.privacySecret
      : null;
  const isPublic = group?.privacyLevel === "public_group";

  // Fallback: generic Theta card (no group found)
  if (!group) {
    return new ImageResponse(
      <div
        style={{
          display: "flex",
          width: 1200,
          height: 630,
          alignItems: "center",
          justifyContent: "center",
          background: "#e6e5ff",
          fontFamily,
        }}
      >
        <img
          src={`${BASE_URL}/icon-192.png`}
          style={{ width: 120, height: 120, borderRadius: 24 }}
          alt=""
        />
      </div>,
      { ...size, fonts }
    );
  }

  return new ImageResponse(
    // Page background (#f9fafb = gray-50, same as the /grupper page)
    <div style={{ display: "flex", width: 1200, height: 630, backgroundColor: "#f9fafb", alignItems: "center", justifyContent: "center", fontFamily }}>

      {/* Card: close to full bleed, white, rounded-xl, border-gray-200 */}
      <div style={{ display: "flex", flexDirection: "column", width: 1160, height: 590, backgroundColor: "white", borderRadius: 16, border: "1.5px solid #e5e7eb", overflow: "hidden" }}>

        <div style={{ display: "flex", width: 1160, height: 280, flexShrink: 0, alignItems: "center", justifyContent: "center", background: coverUrl ? "transparent" : "#e6e5ff" }}>
          {coverUrl
            ? <img src={coverUrl} style={{ width: 1160, height: 280, objectFit: "cover" }} alt="" />
            : <div style={{ display: "flex", fontSize: 110, fontWeight: 700, color: "#b4affe" }}>{initial}</div>
          }
        </div>

        <div style={{ display: "flex", flexDirection: "column", flex: 1, padding: "28px 40px", justifyContent: "space-between" }}>

          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", fontSize: 52, fontWeight: 600, color: "#111827", lineHeight: 1.2, marginBottom: 12 }}>{name}</div>

            <div style={{ display: "flex", flexDirection: "row", alignItems: "center" }}>
              <div style={{ display: "flex", fontSize: 26, color: "#9ca3af" }}>
                {memberCount !== null ? memberCountLabel(memberCount, locale) : ""}
              </div>
              {privacyLabel
                ? <div style={{ display: "flex", flexDirection: "row", alignItems: "center" }}>
                    <div style={{ display: "flex", fontSize: 26, color: "#d1d5db", marginLeft: 12, marginRight: 12 }}>·</div>
                    <div style={{ display: "flex", paddingTop: 4, paddingBottom: 4, paddingLeft: 10, paddingRight: 10, borderRadius: 6, fontSize: 20, fontWeight: 500, backgroundColor: isPublic ? "#f0fdf4" : "#fffbeb", color: isPublic ? "#15803d" : "#b45309" }}>{privacyLabel}</div>
                  </div>
                : null
              }
            </div>

            {description
              ? <div style={{ display: "flex", fontSize: 26, color: "#6b7280", lineHeight: 1.5, marginTop: 14 }}>{description.slice(0, 120)}</div>
              : null
            }
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <img src={`${BASE_URL}/icon-192.png`} style={{ width: 36, height: 36, borderRadius: 8 }} alt="" />
          </div>

        </div>
      </div>
    </div>,
    { ...size, fonts }
  );
}
