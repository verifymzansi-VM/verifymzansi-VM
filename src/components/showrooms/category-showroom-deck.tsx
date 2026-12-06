"use client";

import { useCallback, useEffect } from "react";
import { ShowroomCardCarousel, type CarouselItem } from "./showroom-card-carousel";
import { setLiveFront } from "./live-post-store";

/**
 * Desktop area welcome: the home page's showroom carousel, smaller and with
 * one card on each side of the front one. It tells the welcome's Explore
 * button which post is at the front.
 */
export function CategoryShowroomDeck({
  items,
  surface,
  frontKey,
}: {
  items: CarouselItem[];
  surface: string;
  frontKey: string;
}) {
  const onActiveItemChange = useCallback(
    (item: CarouselItem | undefined) => setLiveFront(frontKey, item?.href),
    [frontKey]
  );
  useEffect(() => () => setLiveFront(frontKey, undefined), [frontKey]);
  return (
    <div className="category-deck" data-testid="category-showroom-deck">
      <ShowroomCardCarousel
        items={items}
        surface={surface}
        sideCards={1}
        onActiveItemChange={onActiveItemChange}
        prioritizeActiveImage={false}
        className="bg-none dark:bg-none"
      />
    </div>
  );
}
