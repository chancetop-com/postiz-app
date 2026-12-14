'use client';

import { usePathname } from 'next/navigation';
import { useMenuItem } from '@gitroom/frontend/components/layout/top.menu';
export const Title = () => {
  const path = usePathname();
  const { all: menuItems } = useMenuItem();
  const currentTitle = menuItems.find((item) => path.includes(item.path))?.name;

  return <h1 className="truncate">{currentTitle}</h1>;
};
