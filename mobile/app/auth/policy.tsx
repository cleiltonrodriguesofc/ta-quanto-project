import { PRIMARY_BLUE } from '@/constants/colors';
import React from 'react';
import { ScrollView, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';

export default function PolicyScreen() {
  const router = useRouter();
  return <ScrollView contentContainerStyle={styles.content}>
    <TouchableOpacity accessibilityRole="button" onPress={() => router.back()}><Text style={styles.link}>Voltar</Text></TouchableOpacity>
    <Text style={styles.heading}>Termos de uso — piloto</Text>
    <Text style={styles.body}>O TáQuanto? permite consultar, comparar e compartilhar preços de supermercados. Os preços são observações feitas pelos participantes, podem mudar, conter erros ou estar desatualizados. Confirme o valor na loja antes da compra.</Text>
    <Text style={styles.body}>Ao contribuir, informe dados de produtos e preços reais. Não publique informações pessoais de terceiros, imagens indevidas ou dados falsos. Proteja sua senha e não compartilhe códigos de confirmação.</Text>
    <Text style={styles.heading}>Aviso de privacidade — piloto</Text>
    <Text style={styles.body}>Usamos seu nome, e-mail, credenciais protegidas, informações de sessão, contribuições, listas e dados de perfil para permitir o acesso à conta e manter as funcionalidades do aplicativo. A consulta de preços não exige criação de conta.</Text>
    <Text style={styles.body}>Dados compartilhados de produtos, imagens e preços podem ser consultados pela comunidade. Evite incluir dados pessoais em suas contribuições. O aplicativo pode solicitar acesso à câmera e à localização para funções específicas. O backend e o banco de dados utilizam Render e Supabase; o envio de códigos utiliza a Gmail API quando habilitado.</Text>
    <Text style={styles.body}>As missões e o XP usam registros de contribuições. O ranking é opcional e usa um apelido aleatório; grupos privados compartilham apenas o progresso coletivo. A foto de perfil fica disponível somente à própria conta. Se autorizares a contagem de consultas, registramos uma consulta por conta, produto, autor e dia para exibir totais dos últimos 30 dias, sem identificar quem consultou. Podes desativar e apagar tuas consultas contabilizadas nas preferências da comunidade. Produtos acompanhados são privados.</Text>
    <Text style={styles.body}>Notificações são opcionais e podem ser desativadas por aparelho. Quando autorizadas, usamos um identificador de entrega Expo associado à sessão, compartilhado com Expo e os serviços de entrega do sistema (Firebase ou Apple). Os avisos não incluem nomes, e-mails, localização ou dados de compra na tela bloqueada. Tokens de sessões revogadas e inválidos são descartados pelo servidor.</Text>
    <Text style={styles.body}>Durante o piloto, registramos o horário da última atividade do aplicativo quando estás conectado à conta, além dos registros necessários de sessões, preços e listas. Esses dados permitem avaliar a adesão e a utilização das funções. O sinal de presença não coleta localização, conteúdo das listas nem identificadores do aparelho.</Text>
    <Text style={styles.body}>Sugestões e elogios são vinculados à tua conta e enviados somente à administração para melhorar o aplicativo. Não inclua senhas nem dados pessoais de terceiros. As mensagens são removidas quando excluis a conta.</Text>
    <Text style={styles.body}>Podes excluir tua conta definitivamente no Perfil ou pelo site, na página de exclusão de conta. Serão removidos o perfil, as sessões, listas, histórico de preços, progresso e preferências. Informações não pessoais e imagens do catálogo coletivo podem permanecer; solicite a remoção de imagens com dados pessoais pelo canal de atendimento.</Text>
    <Text style={styles.body}>Versão do piloto: 19/12/2026. Este aviso é preliminar e deve ser revisado e complementado com os dados do responsável, canais de atendimento, retenção e direitos antes da distribuição pública.</Text>
  </ScrollView>;
}
const styles = StyleSheet.create({
  content: { padding: 24, paddingTop: 60, paddingBottom: 48, gap: 16, backgroundColor: '#fff' },
  heading: { color: '#222', fontSize: 23, fontWeight: 'bold' },
  body: { color: '#333', fontSize: 16, lineHeight: 25 },
  link: { color: PRIMARY_BLUE, fontWeight: '600', fontSize: 16 },
});
