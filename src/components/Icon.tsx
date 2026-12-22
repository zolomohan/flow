import {
  AlertCircle, AppWindow, ArrowDownLeft, ArrowLeftRight, ArrowRight, ArrowUp, ArrowUpDown, ArrowUpRight,
  Award, Banknote, Beer, Bike, Bitcoin, BookOpen, Bookmark, Box, Brain, Briefcase,
  Building2, Bus, Cake, CalendarDays, Candy, Car, CarFront, CarTaxiFront, Check,
  CheckCheck, ChevronDown, ChevronLeft, ChevronRight, ChevronsUpDown, CircleCheckBig,
  CircleDashed, CircleHelp, Clapperboard, Coffee, Cog, Coins, Cookie, CornerUpLeft,
  Copy, Cpu, CreditCard, Croissant, Download, Drama, Droplets, Dumbbell, Equal, FileUp,
  EyeOff, FileText, Flag, Flower2, Folder, FolderMinus, FolderOpen, ForkKnifeCrossed,
  Fuel, Gamepad2, Gem, Gift, Glasses, Globe, GraduationCap, Grid2x2,
  GripVertical, Hammer, HandHeart, HandPlatter, Handshake, HeartHandshake,
  HeartPulse, Heart, Hospital, Hourglass, House, IceCreamCone, Inbox, Info, KeyRound, Mail,
  Landmark, Laptop, Mic,
  LayoutDashboard, Lightbulb, Link2, ListFilter, Luggage, MessagesSquare, Milk, MonitorSmartphone, Moon,
  MoreHorizontal, Music, Palette, PanelLeft, Palmtree, PartyPopper, Pencil, PencilRuler, Percent,
  Paperclip, PiggyBank, Pill, Pizza, Plane, Plus, Popcorn, Receipt, RefreshCw, Repeat, Salad,
  Sandwich, Scale, Scissors, ScrollText, Search, Settings, Shapes, ShieldCheck, Shirt,
  ShoppingBag, ShoppingBasket, ShoppingCart, SlidersHorizontal, Smartphone, Sofa, Soup,
  Sparkles, Speaker, Split, SprayCan, Square, SquareParking, Stethoscope, Store, Sun, Syringe,
  Tag, Tags, Tent, Ticket, TrainFront, Trash2, TrendingDown, TrendingUp, Trophy, Undo2,
  UserRound, UsersRound, ContactRound,
  Users, Utensils, Wallet, WalletCards, Watch, Waves, Wifi, Wine, Wrench, X, Zap,
  Accessibility, ALargeSmall, Contrast, DatabaseBackup, Eye, HardDrive, Monitor, SunMoon, Type,
  CalendarRange, Hash, Lock, Clock3, Camera, QrCode, ScanLine, Merge,
  type LucideIcon,
} from 'lucide-react';

/**
 * A closed registry rather than a dynamic import, so the bundle only carries
 * glyphs we actually offer in the pickers.
 */
export const ICONS: Record<string, LucideIcon> = {
  'alert-circle': AlertCircle,
  'app-window': AppWindow,
  'arrow-down-left': ArrowDownLeft,
  'arrow-left-right': ArrowLeftRight,
  'arrow-right': ArrowRight,
  'arrow-up': ArrowUp,
  'arrow-up-down': ArrowUpDown,
  'arrow-up-right': ArrowUpRight,
  'panel-left': PanelLeft,
  award: Award,
  banknote: Banknote,
  beer: Beer,
  bike: Bike,
  bitcoin: Bitcoin,
  'book-open': BookOpen,
  bookmark: Bookmark,
  box: Box,
  brain: Brain,
  briefcase: Briefcase,
  'building-2': Building2,
  bus: Bus,
  cake: Cake,
  'calendar-days': CalendarDays,
  candy: Candy,
  car: Car,
  'car-front': CarFront,
  'car-taxi-front': CarTaxiFront,
  check: Check,
  'check-check': CheckCheck,
  'check-circle-2': CircleCheckBig,
  'chevron-down': ChevronDown,
  'chevron-left': ChevronLeft,
  'chevron-right': ChevronRight,
  'chevrons-up-down': ChevronsUpDown,
  'circle-dashed': CircleDashed,
  'circle-help': CircleHelp,
  copy: Copy,
  clapperboard: Clapperboard,
  coffee: Coffee,
  cog: Cog,
  coins: Coins,
  cookie: Cookie,
  'corner-up-left': CornerUpLeft,
  cpu: Cpu,
  'credit-card': CreditCard,
  croissant: Croissant,
  download: Download,
  drama: Drama,
  droplets: Droplets,
  dumbbell: Dumbbell,
  equal: Equal,
  'file-up': FileUp,
  'eye-off': EyeOff,
  'file-text': FileText,
  flag: Flag,
  'flower-2': Flower2,
  folder: Folder,
  'folder-minus': FolderMinus,
  'folder-open': FolderOpen,
  fuel: Fuel,
  'gamepad-2': Gamepad2,
  gem: Gem,
  gift: Gift,
  glasses: Glasses,
  globe: Globe,
  'graduation-cap': GraduationCap,
  'grid-2x2': Grid2x2,
  'grip-vertical': GripVertical,
  hammer: Hammer,
  'hand-heart': HandHeart,
  'hand-platter': HandPlatter,
  handshake: Handshake,
  heart: Heart,
  'heart-handshake': HeartHandshake,
  'heart-pulse': HeartPulse,
  hospital: Hospital,
  hourglass: Hourglass,
  house: House,
  'ice-cream-cone': IceCreamCone,
  inbox: Inbox,
  mail: Mail,
  info: Info,
  'key-round': KeyRound,
  landmark: Landmark,
  laptop: Laptop,
  'layout-dashboard': LayoutDashboard,
  lightbulb: Lightbulb,
  link: Link2,
  'list-filter': ListFilter,
  luggage: Luggage,
  'messages-square': MessagesSquare,
  mic: Mic,
  milk: Milk,
  'monitor-smartphone': MonitorSmartphone,
  moon: Moon,
  'more-horizontal': MoreHorizontal,
  music: Music,
  palette: Palette,
  palmtree: Palmtree,
  'party-popper': PartyPopper,
  pencil: Pencil,
  'pencil-ruler': PencilRuler,
  percent: Percent,
  paperclip: Paperclip,
  'piggy-bank': PiggyBank,
  pill: Pill,
  pizza: Pizza,
  plane: Plane,
  plus: Plus,
  popcorn: Popcorn,
  receipt: Receipt,
  'refresh-cw': RefreshCw,
  repeat: Repeat,
  salad: Salad,
  sandwich: Sandwich,
  scale: Scale,
  scissors: Scissors,
  'scroll-text': ScrollText,
  search: Search,
  settings: Settings,
  accessibility: Accessibility,
  'a-large-small': ALargeSmall,
  contrast: Contrast,
  'database-backup': DatabaseBackup,
  eye: Eye,
  'hard-drive': HardDrive,
  monitor: Monitor,
  'sun-moon': SunMoon,
  type: Type,
  'calendar-range': CalendarRange,
  hash: Hash,
  lock: Lock,
  'clock-3': Clock3,
  camera: Camera,
  'qr-code': QrCode,
  'scan-line': ScanLine,
  merge: Merge,
  shapes: Shapes,
  'shield-check': ShieldCheck,
  shirt: Shirt,
  'shopping-bag': ShoppingBag,
  'shopping-basket': ShoppingBasket,
  'shopping-cart': ShoppingCart,
  'sliders-horizontal': SlidersHorizontal,
  smartphone: Smartphone,
  sofa: Sofa,
  soup: Soup,
  sparkles: Sparkles,
  speaker: Speaker,
  split: Split,
  'spray-can': SprayCan,
  square: Square,
  'square-parking': SquareParking,
  stethoscope: Stethoscope,
  store: Store,
  sun: Sun,
  syringe: Syringe,
  tag: Tag,
  tags: Tags,
  tent: Tent,
  ticket: Ticket,
  'train-front': TrainFront,
  'trash-2': Trash2,
  'trending-down': TrendingDown,
  'trending-up': TrendingUp,
  trophy: Trophy,
  'undo-2': Undo2,
  'user-round': UserRound,
  'contact-round': ContactRound,
  users: Users,
  'users-round': UsersRound,
  utensils: Utensils,
  'utensils-crossed': ForkKnifeCrossed,
  wallet: Wallet,
  'wallet-cards': WalletCards,
  watch: Watch,
  waves: Waves,
  wifi: Wifi,
  wine: Wine,
  wrench: Wrench,
  x: X,
  zap: Zap,
};

/**
 * The category picker, in shelves. A flat wall of a hundred glyphs is a
 * worse picker than a short one — the headings are what make a long list
 * scannable, and they are what let it be long enough to hold a real icon
 * for "Cubing" as well as one for "Food".
 */
export const CATEGORY_ICON_GROUPS: { label: string; icons: string[] }[] = [
  {
    label: 'Food & drink',
    icons: [
      'utensils', 'utensils-crossed', 'soup', 'pizza', 'sandwich', 'salad',
      'croissant', 'cookie', 'cake', 'candy', 'ice-cream-cone', 'coffee',
      'beer', 'wine', 'milk', 'hand-platter', 'shopping-basket',
    ],
  },
  {
    label: 'Home & bills',
    icons: [
      'house', 'key-round', 'sofa', 'lightbulb', 'zap', 'droplets', 'wrench',
      'hammer', 'spray-can', 'receipt', 'repeat', 'calendar-days',
    ],
  },
  {
    label: 'Getting around',
    icons: [
      'car', 'car-front', 'car-taxi-front', 'bike', 'bus', 'train-front',
      'plane', 'fuel', 'square-parking', 'luggage', 'tent', 'palmtree',
    ],
  },
  {
    label: 'Shopping',
    icons: [
      'shopping-bag', 'shopping-cart', 'store', 'shirt', 'watch', 'glasses',
      'gem', 'tag', 'gift', 'box',
    ],
  },
  {
    label: 'Health & self',
    icons: [
      'heart-pulse', 'stethoscope', 'hospital', 'pill', 'syringe', 'dumbbell',
      'scissors', 'flower-2', 'brain', 'waves',
    ],
  },
  {
    label: 'Play',
    icons: [
      'clapperboard', 'popcorn', 'gamepad-2', 'music', 'drama', 'ticket',
      'palette', 'book-open', 'trophy', 'flag', 'shapes', 'party-popper',
      'sparkles',
    ],
  },
  {
    label: 'Tech & work',
    icons: [
      'cpu', 'laptop', 'smartphone', 'monitor-smartphone', 'app-window',
      'wifi', 'globe', 'briefcase', 'graduation-cap', 'pencil-ruler',
      'pencil', 'cog',
    ],
  },
  {
    label: 'Money & people',
    icons: [
      'landmark', 'coins', 'banknote', 'piggy-bank', 'percent', 'scale',
      'credit-card', 'wallet', 'trending-up', 'trending-down', 'undo-2',
      'award', 'sliders-horizontal', 'shield-check', 'scroll-text',
      'handshake', 'heart-handshake', 'hand-heart', 'users', 'users-round',
      'heart', 'tags', 'circle-help', 'circle-dashed',
    ],
  },
];

/** Icon names offered when creating a category, flattened. */
export const CATEGORY_ICONS = CATEGORY_ICON_GROUPS.flatMap((g) => g.icons);

/**
 * What a folder can wear. The category shelves, with a shelf of its own in
 * front: a folder is usually a trip, a place, a project or a person, and the
 * glyphs for those are scattered across shelves named after spending.
 */
export const FOLDER_ICON_GROUPS: { label: string; icons: string[] }[] = [
  {
    label: 'Folders',
    icons: [
      'folder', 'folder-open', 'luggage', 'plane', 'house', 'hammer',
      'briefcase', 'graduation-cap', 'party-popper', 'heart', 'users-round',
      'box', 'tent', 'palmtree', 'gift', 'shapes',
    ],
  },
  ...CATEGORY_ICON_GROUPS,
];

/** Icon names offered when creating an account. */
export const ACCOUNT_ICONS = [
  'landmark', 'building-2', 'credit-card', 'wallet', 'wallet-cards', 'banknote',
  'coins', 'piggy-bank', 'trending-up', 'smartphone', 'bitcoin', 'briefcase',
];

export function Icon({
  name,
  size = 18,
  strokeWidth = 1.9,
  className,
}: {
  name: string | null | undefined;
  size?: number;
  strokeWidth?: number;
  className?: string;
}) {
  const Glyph = ICONS[name ?? ''] ?? CircleDashed;
  return <Glyph size={size} strokeWidth={strokeWidth} className={className} />;
}

/**
 * Siri's mark, as Apple draws it.
 *
 * Drawn rather than added to the registry above: that is a map of Lucide
 * glyphs, and this is a single traced path with its own aspect and its own
 * fill rule. It takes `currentColor` like every other icon in the sidebar, so
 * it dims and lifts with the nav line it sits on instead of shouting in
 * colour beside a row of grey strokes.
 */
export function SiriMark({ size = 17 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 426.26 425.91"
      fill="currentColor"
      aria-hidden
      focusable="false"
    >
      <path fillRule="evenodd" d="M376.36 288.56C347.8 350.11 285.45 392.8 213.13 392.8c-64.02 0-120.22-33.45-152.09-83.82 11.67 6.13 24.47 10.2 37.92 11.65 57.77 6.2 107.13-25.2 147.04-65.11l-23.41-23.41c-37.37 37.37-77.27 60.2-120.09 55.6-36.22-3.89-66.53-36.21-69.2-72.35l-.02-2.4c0-4.33.15-8.62.45-12.88l.19-1.46c2.59-18.72 8.27-29.69 21.79-43.87 11.5-12.06 29.88-16.91 52.16-14.56 22.14 2.33 45.31 11.61 62.43 23.8 28.01 19.95 58.99 46.56 108.69 96.92 19.33 19.59 49.75 33.11 78.47 31.31 6.64-.42 12.96-1.67 18.89-3.65zm16.32-65.2a46.31 46.31 0 0 1-.68 3.62c-4.3 18.71-18.42 31.04-36.61 32.18-17.94 1.13-39.32-7.84-52.82-21.52-50.4-51.06-82.88-79.14-113.05-100.62-21.51-15.32-50.06-26.8-78.17-29.76-15.48-1.63-31.69-.73-46.69 4.17 32.4-47.29 86.81-78.32 148.47-78.32 77.05 0 142.79 48.46 168.4 116.56-10.27-4.06-21.73-5.48-33.76-3.32-23.6 4.26-47.76 17.37-71 40.6l23.41 23.41c19.55-19.55 37.88-28.62 53.46-31.43 17.87-3.22 37.38 12.41 39.33 33.94v.08c0 3.49-.1 6.96-.3 10.4zm33.4-11.8C425.34 94.59 330.28 0 213.13 0S8.93 86.83.76 196.98c-.45 3.92-.7 7.87-.76 11.87a98.84 98.84 0 0 0 .2 7.9c2.02 115.86 96.58 209.16 212.92 209.16s205.53-88.09 212.53-199.37c.53-4.23.72-8.67.51-13.38-.02-.53-.06-1.07-.09-1.6z" />
    </svg>
  );
}
