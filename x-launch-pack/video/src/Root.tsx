import { Composition } from "remotion";
import { Live, Post } from "./Live";
export const Root = () => <>
  <Composition id="post1" component={Post} durationInFrames={820} fps={60} width={1920} height={1080} />
  <Composition id="live" component={Live} durationInFrames={600} fps={60} width={1920} height={1080} />
</>;
