import { useQuery } from "@tanstack/react-query";
import type { components } from "@theta/api-client";
import { dataOf, thetaApi } from "@/lib/api/theta";

/** The YouTube facade's title and channel (OSO-899) — from our API, so nothing of Google's loads before play (OSO-770). */
export function useYouTubeVideo(videoId: string) {
  return useQuery({
    queryKey: ["youtube-video", videoId],
    queryFn: async () =>
      dataOf<components["schemas"]["YouTubeVideo"] | null>(
        await thetaApi.http.GET("/link-previews/youtube/{videoId}", {
          params: { path: { videoId } },
        }),
      ),
    staleTime: 60 * 60 * 1000,
    retry: false,
  });
}
