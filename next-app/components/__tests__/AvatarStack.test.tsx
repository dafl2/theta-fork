import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { AvatarStack } from "../AvatarStack";

/** The notification rows' actors, in one 40px slot (OSO-605, OSO-624). */
describe("AvatarStack", () => {
  const three = {
    primaryUrl: "https://cdn.example.com/a.jpg",
    primaryName: "Ada",
    otherUrls: ["https://cdn.example.com/b.jpg", "https://cdn.example.com/c.jpg"],
    otherNames: ["Bo", "Cecilie"],
  };

  function faceClasses(container: HTMLElement) {
    return Array.from(container.querySelectorAll("img")).map((img) => img.className);
  }

  /** OSO-624: text beside the stack starts in one column however many
      faces there are, so each count must come out exactly 40px wide. */
  it("fits one, two or three faces into the same 40px slot", () => {
    const one = render(<AvatarStack primaryUrl={three.primaryUrl} primaryName="Ada" />);
    expect(faceClasses(one.container)).toEqual([expect.stringContaining("w-10")]);

    const two = render(
      <AvatarStack {...three} otherUrls={three.otherUrls.slice(0, 1)} otherNames={["Bo"]} />,
    );
    faceClasses(two.container).forEach((cls) => expect(cls).toContain("w-6"));
    expect(two.container.querySelector(".-space-x-2")).not.toBeNull();

    const all = render(<AvatarStack {...three} />);
    faceClasses(all.container).forEach((cls) => expect(cls).toContain("w-5"));
    expect(all.container.querySelector(".-space-x-2\\.5")).not.toBeNull();
  });

  it("never shows more than three faces", () => {
    const { container } = render(
      <AvatarStack
        {...three}
        otherUrls={["b", "c", "d", "e"].map((n) => `https://cdn.example.com/${n}.jpg`)}
        otherNames={["Bo", "Cecilie", "Dagmar", "Erik"]}
      />,
    );

    expect(faceClasses(container)).toHaveLength(3);
  });
});
