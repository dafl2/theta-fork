import { ImageResponse } from "next/og";
import { thetaServerApi } from "@/lib/api/theta-server";
import m from "@/lib/i18n/messages/invitations";
import chips from "@/lib/i18n/messages/cLinkPreview";
import { backendImageDataUri, loadFont, publicFileDataUri } from "@/lib/api/og-image";
import { defaultTileColors, initialsOf } from "@/lib/tileColors";
import RootImage from "@/app/opengraph-image";

/**
 * THE PICTURE A SHARED INVITATION LINK UNFURLS INTO — OSO-1556
 *
 * The group's tile (its cover's square, or its colour and initials as in every
 * list), its name, its privacy level, and the face of the person inviting.
 * Why the link may show all of that is in `page.tsx`.
 *
 * READABLE AS A THUMBNAIL. Messenger and SMS draw this about 300 px wide, a
 * quarter of its size, so there are three things on it and all of them are
 * big. Danish whoever asks (docs/i18n/README.md, link previews).
 *
 * NOTHING FAILS THE PICTURE. A cover or a face that will not load draws the
 * tile or the initials; a token that does not resolve gets the root card.
 */
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const HEADERS = {
  // The URL carries the live token, as the page's does (see its noindex), and
  // a revoked link should stop drawing its group within the hour.
  "X-Robots-Tag": "noindex",
  "Cache-Control": "public, max-age=3600, no-transform",
};

const TILE = 300;
const FACE = 80;

/** Shorter names draw bigger: a thumbnail's worth of name either way. */
function nameSize(name: string): number {
  const length = Array.from(name).length;
  if (length <= 16) return 84;
  if (length <= 30) return 68;
  return 56;
}

export default async function Image({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  let link = null;
  try {
    const api = await thetaServerApi();
    const { data } = await api.http.GET("/invite-links/token/{token}", {
      params: { path: { token } },
    });
    link = data?.data ?? null;
  } catch {}
  // The root card under THIS route's headers: its own default is a year,
  // immutable, and a backend blip during the first scrape would pin a live
  // link to the generic card for that long.
  if (!link) {
    const root = await RootImage();
    return new Response(root.body, { status: root.status, headers: { ...HEADERS, "content-type": "image/png" } });
  }

  const t = m.da;
  const name = link.groupName;
  const [cover, face] = await Promise.all([
    link.groupCoverImageUrl ? backendImageDataUri(link.groupCoverImageUrl) : null,
    link.inviter ? backendImageDataUri(link.inviter.avatar.large) : null,
  ]);
  const tile = defaultTileColors(Number(link.groupId));
  const chip = {
    public_group: chips.da.publicGroup,
    private_group: chips.da.privateGroup,
    secret_group: chips.da.secretGroup,
  }[link.groupPrivacyLevel];
  const isPublic = link.groupPrivacyLevel === "public_group";

  const fonts = (
    [
      ["Inter", "inter-400.woff", 400],
      ["Inter", "inter-700.woff", 700],
      ["Neureal", "neureal-regular.woff", 400],
    ] as const
  ).flatMap(([family, file, weight]) => {
    const data = loadFont(file);
    return data ? [{ name: family, data, weight, style: "normal" as const }] : [];
  });
  const logo = publicFileDataUri("favicon.png", "image/png");

  return new ImageResponse(
    <div
      style={{
        display: "flex",
        width: 1200,
        height: 630,
        padding: "0 72px",
        alignItems: "center",
        backgroundColor: "#f3f4f6",
        fontFamily: "Inter, sans-serif",
        position: "relative",
      }}
    >
      <div
        style={{
          display: "flex",
          flexShrink: 0,
          width: TILE,
          height: TILE,
          borderRadius: 56,
          overflow: "hidden",
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: tile.background,
        }}
      >
        {cover ? (
          <img src={cover} width={TILE} height={TILE} style={{ objectFit: "cover" }} alt="" />
        ) : (
          <div style={{ display: "flex", fontSize: 128, fontWeight: 700, color: tile.letter }}>
            {initialsOf(name)}
          </div>
        )}
      </div>

      <div style={{ display: "flex", flexDirection: "column", flex: 1, marginLeft: 56, minWidth: 0 }}>
        {link.inviter ? (
          <div style={{ display: "flex", alignItems: "center", marginBottom: 28 }}>
            {face ? (
              <img src={face} width={FACE} height={FACE} style={{ borderRadius: FACE }} alt="" />
            ) : (
              <div
                style={{
                  display: "flex",
                  width: FACE,
                  height: FACE,
                  borderRadius: FACE,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: "#7b59fe",
                  color: "white",
                  fontSize: 40,
                  fontWeight: 700,
                }}
              >
                {initialsOf(link.inviter.name, 1)}
              </div>
            )}
            <div
              style={{
                display: "block",
                marginLeft: 20,
                fontSize: 44,
                color: "#4b5563",
                lineClamp: 1,
              }}
            >
              {t.invitingYou(link.inviter.name)}
            </div>
          </div>
        ) : null}

        <div
          style={{
            display: "block",
            fontSize: nameSize(name),
            fontWeight: 700,
            color: "#111827",
            lineHeight: 1.1,
            lineClamp: 3,
          }}
        >
          {name}
        </div>

        <div style={{ display: "flex", marginTop: 32 }}>
          <div
            style={{
              display: "flex",
              padding: "8px 22px",
              borderRadius: 999,
              fontSize: 32,
              fontWeight: 700,
              backgroundColor: isPublic ? "#dcfce7" : "#fef3c7",
              color: isPublic ? "#15803d" : "#b45309",
            }}
          >
            {chip}
          </div>
        </div>
      </div>

      <div style={{ display: "flex", position: "absolute", right: 56, bottom: 40, alignItems: "center" }}>
        {logo ? <img src={logo} width={40} height={40} alt="" /> : null}
        <div
          style={{
            display: "flex",
            marginLeft: 8,
            fontSize: 44,
            fontFamily: "Neureal, Inter, sans-serif",
            color: "#7b59fe",
            letterSpacing: "-1px",
          }}
        >
          Theta{/* i18n-ignore: the product name */}
        </div>
      </div>
    </div>,
    { ...size, fonts, headers: HEADERS },
  );
}
