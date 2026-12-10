/**
 * Seasonal looks. The season only changes colours and decoration (see the CSS
 * file for each one); it never changes how the tool works.
 *
 * To add a season: add it to SEASONS, then write its styles in a CSS file that
 * starts every rule with html[data-season='<id>'] and import it in main.tsx.
 */

interface Season {
  id: string;
  /** First and last day, as [month, day]. A season may run over New Year. */
  from: readonly [number, number];
  to: readonly [number, number];
  /** Colour of the browser's own bar on phones. Matches the header. */
  themeColor: string;
}

export const SEASONS = [
  { id: 'christmas', from: [12, 1], to: [1, 5], themeColor: '#0e3328' }
] as const satisfies readonly Season[];

const dayNumber = ([month, day]: readonly [number, number]) => month * 100 + day;

/** The season on this date, by the device's own clock. Null outside every season. */
export function seasonOn(date: Date): Season | null {
  const today = dayNumber([date.getMonth() + 1, date.getDate()]);
  return (
    SEASONS.find((season: Season) => {
      const from = dayNumber(season.from);
      const to = dayNumber(season.to);
      return from <= to ? today >= from && today <= to : today >= from || today <= to;
    }) ?? null
  );
}

/** ?season=christmas previews a season on any day; ?season=none shows the everyday look. */
export function chooseSeason(search: string, date: Date): Season | null {
  const asked = new URLSearchParams(search).get('season');
  if (asked === 'none') return null;
  return SEASONS.find(season => season.id === asked) ?? seasonOn(date);
}

/** Dresses the page for the season, and checks again whenever the page is reopened. */
export function startSeason(): void {
  const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  const everydayColor = themeColor?.content ?? '';

  const apply = () => {
    const season = chooseSeason(window.location.search, new Date());
    if (season) document.documentElement.dataset.season = season.id;
    else delete document.documentElement.dataset.season;
    if (themeColor) themeColor.content = season?.themeColor ?? everydayColor;
  };

  apply();
  // Handhelds can keep the page open for days
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') apply();
  });
}
