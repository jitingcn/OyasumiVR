import { Image, View } from "nsh";
import { FLAG_SVGS, resolveFlagCode, type FlagCode } from "./flag-icons";

export { resolveFlagCode, type FlagCode };

const flagUriCache = new Map<string, string>();

function buildFlagUri(code: FlagCode, width: number, height: number): string {
  const key = `${code}|${width}|${height}`;
  const cached = flagUriCache.get(key);
  if (cached !== undefined) return cached;
  const sized = FLAG_SVGS[code].replace("<svg ", `<svg width="${width}" height="${height}" `);
  const uri = `data:image/svg+xml;utf8,${encodeURIComponent(sized)}`;
  flagUriCache.set(key, uri);
  return uri;
}

export interface FlagIconProps {
  /** Locale code (`en`, `cn`, `tw`, `ja`, ...) or ISO 3166-1 alpha-2 flag code (`gb`, `jp`, ...). */
  code: string;
  cnCompliance?: boolean;
  width?: number;
  height?: number;
  testID?: string;
  class?: string;
}

/** Crisp 4:3 SVG country flag rendered via NSH `Image` with rounded corners. */
export function FlagIcon(props: FlagIconProps) {
  const width = () => props.width ?? 20;
  const height = () => props.height ?? Math.round((props.width ?? 20) * 0.75);
  const flag = () => resolveFlagCode(props.code, props.cnCompliance ?? false);

  return (
    <View
      testID={props.testID}
      accessibilityElementsHidden
      class={`shrink-0 overflow-hidden rounded-[2px] border border-surface-3/60 ${props.class ?? ""}`}
      style={{ width: width(), height: height() }}
    >
      <Image
        src={buildFlagUri(flag(), width(), height())}
        style={{ width: width(), height: height() }}
      />
    </View>
  );
}
