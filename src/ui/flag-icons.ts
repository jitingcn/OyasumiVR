/** Crisp 4:3 SVG vector flag definitions for all OyasumiVR supported locales. */
export const FLAG_SVGS = {
  gb: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480"><path fill="#012169" d="M0 0h640v480H0z"/><path fill="#FFF" d="m75 0 244 181L562 0h78v62L400 241l240 178v61h-80L320 301 81 480H0v-60l239-178L0 64V0h75z"/><path fill="#C8102E" d="m424 281 216 159v40L369 281h55zm-184 20 6 35L54 480H0l240-179zM640 0v3L391 191l2-44L590 0h50zM0 0l239 176h-60L0 42V0z"/><path fill="#FFF" d="M241 0v480h160V0H241zM0 160v160h640V160H0z"/><path fill="#C8102E" d="M0 193v96h640v-96H0zM273 0v480h96V0h-96z"/></svg>`,
  cn: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480"><path fill="#ee1c25" d="M0 0h640v480H0z"/><path fill="#ff0" d="m120 72 22 68-58-42h72l-58 42zm114-30 8 24-21-15h26l-21 15zm46 46 8 24-21-15h26l-21 15zm0 64 8 24-21-15h26l-21 15zm-46 46 8 24-21-15h26l-21 15z"/></svg>`,
  tw: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480"><path fill="#fe0000" d="M0 0h640v480H0z"/><path fill="#000095" d="M0 0h320v240H0z"/><circle cx="160" cy="120" r="64" fill="#fff"/><circle cx="160" cy="120" r="46" fill="#000095"/><circle cx="160" cy="120" r="36" fill="#fff"/></svg>`,
  hk: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480"><path fill="#de2910" d="M0 0h640v480H0z"/><g fill="#fff" transform="translate(320 240)"><circle cy="-65" r="28"/><circle cx="62" cy="-20" r="28"/><circle cx="38" cy="52" r="28"/><circle cx="-38" cy="52" r="28"/><circle cx="-62" cy="-20" r="28"/><circle r="18" fill="#de2910"/></g></svg>`,
  jp: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480"><path fill="#fff" d="M0 0h640v480H0z"/><circle cx="320" cy="240" r="144" fill="#bc002d"/></svg>`,
  kr: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480"><path fill="#fff" d="M0 0h640v480H0z"/><circle cx="320" cy="240" r="110" fill="#cd2e3a"/><path fill="#0047a0" d="M210 240a110 110 0 0 0 220 0 55 55 0 0 1-110 0 55 55 0 0 0-110 0z"/><path stroke="#000" stroke-width="18" d="m115 140 55-78m18 92 55-78m18 92 55-78m153-14 55 78m-73-64 55 78m-73-64 55 78M115 340l55 78m18-92 55 78m18-92 55 78m153 14 55-78m-73 64 55-78m-73 64 55-78"/></svg>`,
  fr: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480"><path fill="#fff" d="M0 0h640v480H0z"/><path fill="#002654" d="M0 0h213.3v480H0z"/><path fill="#ce1126" d="M426.7 0H640v480H426.7z"/></svg>`,
  es: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480"><path fill="#aa151b" d="M0 0h640v480H0z"/><path fill="#f1bf00" d="M0 120h640v240H0z"/><rect x="148" y="182" width="64" height="116" rx="10" fill="#aa151b"/></svg>`,
  id: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480"><path fill="#e70011" d="M0 0h640v240H0z"/><path fill="#fff" d="M0 240h640v240H0z"/></svg>`,
  ua: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480"><path fill="#0057b7" d="M0 0h640v240H0z"/><path fill="#ffd700" d="M0 240h640v240H0z"/></svg>`,
  ru: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480"><path fill="#fff" d="M0 0h640v160H0z"/><path fill="#0039a6" d="M0 160h640v160H0z"/><path fill="#d52b1e" d="M0 320h640v160H0z"/></svg>`,
  de: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480"><path fill="#000" d="M0 0h640v160H0z"/><path fill="#d00" d="M0 160h640v160H0z"/><path fill="#ffce00" d="M0 320h640v160H0z"/></svg>`,
  nl: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480"><path fill="#ae1c28" d="M0 0h640v160H0z"/><path fill="#fff" d="M0 160h640v160H0z"/><path fill="#21468b" d="M0 320h640v160H0z"/></svg>`,
  th: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480"><path fill="#a51931" d="M0 0h640v480H0z"/><path fill="#f4f5f8" d="M0 80h640v320H0z"/><path fill="#2d2a4a" d="M0 160h640v160H0z"/></svg>`,
} as const;

export type FlagCode = keyof typeof FLAG_SVGS;

/** Resolves an OyasumiVR locale or raw flag code into a supported `FlagCode`. */
export function resolveFlagCode(code: string, cnCompliance = false): FlagCode {
  const normalized = code.trim().toLowerCase();
  if (normalized === "tw") return cnCompliance ? "hk" : "tw";
  switch (normalized) {
    case "en":
    case "gb":
      return "gb";
    case "cn":
      return "cn";
    case "hk":
      return "hk";
    case "ja":
    case "jp":
      return "jp";
    case "ko":
    case "kr":
      return "kr";
    case "fr":
      return "fr";
    case "es":
      return "es";
    case "id":
      return "id";
    case "uk":
    case "ua":
      return "ua";
    case "ru":
      return "ru";
    case "de":
      return "de";
    case "nl":
      return "nl";
    case "th":
      return "th";
    default:
      return "gb";
  }
}
