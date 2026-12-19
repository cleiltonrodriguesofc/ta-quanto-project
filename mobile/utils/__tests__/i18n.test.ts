import i18n from '../i18n';

describe('Interface em português brasileiro', () => {
  it.each([
    ['products', 'Produtos'],
    ['supermarkets', 'Supermercados'],
    ['scan_product', 'Escanear produto'],
    ['home_welcome', 'Bem-vindo!'],
    ['home_prices_unavailable', 'Não foi possível carregar os preços.'],
    ['rename_list', 'Renomear lista'],
    ['delete', 'Excluir'],
    ['login_required', 'Entre na sua conta para continuar.'],
    ['no_address', 'Endereço não informado'],
    ['confirm_and_add', 'Confirmar e adicionar'],
    ['routes', 'Rotas'],
    ['rank', 'Classificação'],
    ['streak', 'Dias consecutivos'],
  ])('traduz %s', (key, expected) => {
    expect(i18n.language).toBe('pt-BR');
    expect(i18n.t(key)).toBe(expected);
  });
});
