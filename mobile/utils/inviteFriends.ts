import { Share } from 'react-native';

export async function inviteFriends(code?: string) {
  const configured = process.env.EXPO_PUBLIC_INVITE_URL?.trim();
  const link = configured && /^https:\/\/[^\s]+$/.test(configured) ? configured : '';
  await Share.share({ message: ['Vem conhecer o TáQuanto?! Compare preços de supermercados, economize e compartilhe ofertas com a comunidade.', link || 'Peça o link de instalação do piloto ao desenvolvedor.', code ? 'Código do nosso desafio no app: ' + code : ''].filter(Boolean).join('\n\n') });
}
