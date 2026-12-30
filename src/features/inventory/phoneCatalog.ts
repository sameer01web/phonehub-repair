import { WORKSHOP_DEFECT_LABELS } from "@/features/repairs/defects";

export interface PhoneModelSpec {
  model: string;
  colors: string[];
}

export const PHONE_CATALOG: Record<string, PhoneModelSpec[]> = {
  Apple: [
    { model: "iPhone 16 Pro Max", colors: ["Desert Titanium", "Natural Titanium", "White Titanium", "Black Titanium"] },
    { model: "iPhone 16 Pro", colors: ["Desert Titanium", "Natural Titanium", "White Titanium", "Black Titanium"] },
    { model: "iPhone 16 Plus", colors: ["Black", "White", "Pink", "Teal", "Ultramarine"] },
    { model: "iPhone 16", colors: ["Black", "White", "Pink", "Teal", "Ultramarine"] },
    { model: "iPhone 15 Pro Max", colors: ["Natural Titanium", "Blue Titanium", "White Titanium", "Black Titanium"] },
    { model: "iPhone 15 Pro", colors: ["Natural Titanium", "Blue Titanium", "White Titanium", "Black Titanium"] },
    { model: "iPhone 15 Plus", colors: ["Black", "Blue", "Green", "Yellow", "Pink"] },
    { model: "iPhone 15", colors: ["Black", "Blue", "Green", "Yellow", "Pink"] },
    { model: "iPhone 14 Pro Max", colors: ["Space Black", "Silver", "Gold", "Deep Purple"] },
    { model: "iPhone 14 Pro", colors: ["Space Black", "Silver", "Gold", "Deep Purple"] },
    { model: "iPhone 14", colors: ["Midnight", "Starlight", "Blue", "Purple", "Red", "Yellow"] },
    { model: "iPhone 13 Pro Max", colors: ["Graphite", "Gold", "Silver", "Sierra Blue", "Alpine Green"] },
    { model: "iPhone 13 Pro", colors: ["Graphite", "Gold", "Silver", "Sierra Blue", "Alpine Green"] },
    { model: "iPhone 13", colors: ["Midnight", "Starlight", "Blue", "Pink", "Green", "Red"] },
    { model: "iPhone 12", colors: ["Black", "White", "Blue", "Green", "Purple", "Red"] },
    { model: "iPhone 11", colors: ["Black", "White", "Green", "Yellow", "Purple", "Red"] },
  ],
  Samsung: [
    { model: "Galaxy S25 Ultra", colors: ["Titanium Black", "Titanium Gray", "Titanium Silverblue", "Titanium Whitesilver"] },
    { model: "Galaxy S24 Ultra", colors: ["Titanium Black", "Titanium Gray", "Titanium Violet", "Titanium Yellow"] },
    { model: "Galaxy S24", colors: ["Onyx Black", "Marble Gray", "Cobalt Violet", "Amber Yellow"] },
    { model: "Galaxy S23 Ultra", colors: ["Phantom Black", "Cream", "Green", "Lavender"] },
    { model: "Galaxy S23", colors: ["Phantom Black", "Cream", "Green", "Lavender"] },
    { model: "Galaxy S22", colors: ["Phantom Black", "Phantom White", "Green", "Pink Gold"] },
    { model: "Galaxy Z Fold 6", colors: ["Silver Shadow", "Pink", "Navy"] },
    { model: "Galaxy Z Flip 6", colors: ["Silver Shadow", "Yellow", "Blue", "Mint"] },
    { model: "Galaxy A55", colors: ["Awesome Iceblue", "Awesome Navy", "Awesome Lilac"] },
    { model: "Galaxy A35", colors: ["Awesome Iceblue", "Awesome Navy", "Awesome Lilac"] },
  ],
  OnePlus: [
    { model: "OnePlus 13", colors: ["Midnight Ocean", "Black Eclipse", "Arctic Dawn"] },
    { model: "OnePlus 12", colors: ["Flowy Emerald", "Silky Black"] },
    { model: "OnePlus 12R", colors: ["Cool Blue", "Iron Gray"] },
    { model: "OnePlus 11", colors: ["Titan Black", "Eternal Green"] },
    { model: "OnePlus Nord 4", colors: ["Obsidian Midnight", "Mercurial Silver", "Oasis Green"] },
    { model: "OnePlus Nord CE 4", colors: ["Dark Chrome", "Celadon Marble"] },
  ],
  Xiaomi: [
    { model: "Xiaomi 14", colors: ["Black", "White", "Jade Green"] },
    { model: "Redmi Note 13 Pro+", colors: ["Fusion Black", "Fusion White", "Fusion Purple"] },
    { model: "Redmi Note 13 Pro", colors: ["Midnight Black", "Arctic White", "Coral Purple"] },
    { model: "Redmi Note 13", colors: ["Stealth Black", "Arctic White", "Prism Gold"] },
    { model: "POCO X6 Pro", colors: ["Specter Black", "Racing Grey", "POCO Yellow"] },
  ],
  Vivo: [
    { model: "Vivo X200 Pro", colors: ["Titanium Grey", "Cosmos Black"] },
    { model: "Vivo X100", colors: ["Stargaze Blue", "Asteroid Black"] },
    { model: "Vivo V40 Pro", colors: ["Ganges Blue", "Titanium Grey"] },
    { model: "Vivo V30", colors: ["Peacock Green", "Andaman Blue", "Classic Black"] },
  ],
  Oppo: [
    { model: "Oppo Find X8", colors: ["Star Grey", "Space Black"] },
    { model: "Oppo Reno 12 Pro", colors: ["Space Brown", "Sunset Gold"] },
    { model: "Oppo F27 Pro+", colors: ["Dusk Pink", "Midnight Navy"] },
  ],
  Realme: [
    { model: "Realme GT 6", colors: ["Fluid Silver", "Razor Green"] },
    { model: "Realme 13 Pro+", colors: ["Monet Gold", "Emerald Green"] },
  ],
  Google: [
    { model: "Pixel 9 Pro", colors: ["Obsidian", "Porcelain", "Hazel", "Rose Quartz"] },
    { model: "Pixel 9", colors: ["Obsidian", "Porcelain", "Wintergreen", "Peony"] },
    { model: "Pixel 8 Pro", colors: ["Obsidian", "Porcelain", "Bay"] },
    { model: "Pixel 8", colors: ["Obsidian", "Hazel", "Rose"] },
  ],
};

export const BRAND_LIST = [...Object.keys(PHONE_CATALOG), "Other"];

export const INITIAL_ISSUE_NO_ISSUE = "No Issue (OK)";
export const INITIAL_ISSUE_OTHER = "Other";

export const INITIAL_ISSUE_OPTIONS = [
  INITIAL_ISSUE_NO_ISSUE,
  ...WORKSHOP_DEFECT_LABELS,
  INITIAL_ISSUE_OTHER,
];
