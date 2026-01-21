export interface SidebarLink {
  label: string;
  link: string;
  translations?: Record<string, string>;
  [key: string]: any;
}

export interface SidebarGroup {
  label: string;
  items: (SidebarLink | SidebarGroup)[];
  collapsed?: boolean;
  translations?: Record<string, string>;
  [key: string]: any;
}

export type SidebarItem = SidebarLink | SidebarGroup;

export type SegmentState = Record<string, Record<string, string>>;
