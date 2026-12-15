import { Dub } from '@gitroom/nestjs-libraries/short-linking/providers/dub';
import { Empty } from '@gitroom/nestjs-libraries/short-linking/providers/empty';
import { ShortLinking } from '@gitroom/nestjs-libraries/short-linking/short-linking.interface';
import { Injectable } from '@nestjs/common';
import { ShortIo } from './providers/short.io';
import { Kutt } from './providers/kutt';
import { LinkDrip } from './providers/linkdrip';
import striptags from 'striptags';
import { schemeUrl } from '@gitroom/helpers/utils/strip.links';

const getProvider = (): ShortLinking => {
  if (process.env.DUB_TOKEN) {
    return new Dub();
  }

  if (process.env.SHORT_IO_SECRET_KEY) {
    return new ShortIo();
  }

  if (process.env.KUTT_API_KEY) {
    return new Kutt();
  }

  if (process.env.LINK_DRIP_API_KEY) {
    return new LinkDrip();
  }

  return new Empty();
};

// Inspect each message independently. Keep image tags byte-for-byte intact,
// even if a link elsewhere in the message happens to point to the same URL.
const shortLinkParts = (message: string, domain: string) => {
  const parts = message.split(/(<img\b[^>]*>)/gi);
  const pattern = new RegExp(schemeUrl.source, 'gmu');
  const urls = new Set<string>();
  for (let i = 0; i < parts.length; i += 2) {
    parts[i] = parts[i]
      .replace(/&amp;/g, '&')
      .replace(/&quest;/g, '?')
      .replace(/&num;/g, '#');
    for (const url of parts[i].match(pattern) ?? []) {
      if (!url.includes(domain)) urls.add(url);
    }
  }
  return { parts, pattern, urls };
};

// a link with non-Latin letters (he.wikipedia.org/wiki/שלום) goes to the
// provider percent-encoded, the way a browser sends it
const toAsciiUrl = (url: string) =>
  url.replace(/[^\x00-\x7F]+/g, (letters) => encodeURIComponent(letters));

@Injectable()
export class ShortLinkService {
  static provider = getProvider();

  askShortLinkedin(messages: string[]): boolean {
    if (ShortLinkService.provider.shortLinkDomain === 'empty') {
      return false;
    }

    const domain = ShortLinkService.provider.shortLinkDomain;
    return messages.some((text) => shortLinkParts(text, domain).urls.size > 0);
  }

  async convertTextToShortLinks(id: string, messagesList: string[]) {
    const provider = ShortLinkService.provider;
    if (provider.shortLinkDomain === 'empty') return messagesList;

    return Promise.all(
      messagesList.map(async (text) => {
        const { parts, pattern, urls } = shortLinkParts(text, provider.shortLinkDomain);
        const replacements = new Map<string, string>();
        await Promise.all(
          Array.from(urls, async (url) => {
            try {
              const short = await provider.convertLinkToShortLink(id, toAsciiUrl(url));
              if (short) replacements.set(url, short);
            } catch (error) {
              console.error('Short link failed:', error);
            }
          })
        );

        for (let i = 0; i < parts.length; i += 2) {
          parts[i] = parts[i].replace(pattern, (url) => replacements.get(url) ?? url);
        }
        return parts.join('');
      })
    );
  }

  async convertShortLinksToLinks(messages: string[]) {
    if (ShortLinkService.provider.shortLinkDomain === 'empty') {
      return messages;
    }

    const urlRegex = /https?:\/\/[^\s/$.?#].[^\s]*/g;
    return Promise.all(
      messages.map(async (text) => {
        const urls = text.match(urlRegex);
        if (!urls) {
          // No URLs found, return the original text
          return text;
        }

        const replacementMap: Record<string, string> = {};

        // Process each URL asynchronously
        await Promise.all(
          urls.map(async (url) => {
            if (url.indexOf(ShortLinkService.provider.shortLinkDomain) > -1) {
              replacementMap[url] =
                await ShortLinkService.provider.convertShortLinkToLink(url);
            } else {
              replacementMap[url] = url; // Keep the original URL if it matches the prefix
            }
          })
        );

        // Replace the URLs in the text with their replacements
        return text.replace(urlRegex, (url) => replacementMap[url]);
      })
    );
  }

  async getStatistics(messages: string[]) {
    if (ShortLinkService.provider.shortLinkDomain === 'empty') {
      return [];
    }

    const mergeMessages = messages.join(' ');
    const regex = new RegExp(
      `https?://${ShortLinkService.provider.shortLinkDomain.replace(
        '.',
        '\\.'
      )}/[^\\s]*`,
      'g'
    );
    const urls = striptags(mergeMessages).match(regex);
    if (!urls) {
      // No URLs found, return the original text
      return [];
    }

    return ShortLinkService.provider.linksStatistics(urls);
  }

  async getAllLinks(id: string) {
    if (ShortLinkService.provider.shortLinkDomain === 'empty') {
      return [];
    }

    return ShortLinkService.provider.getAllLinksStatistics(id, 1);
  }
}
