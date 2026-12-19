// Mock Google Vision API for MVP
// In production, this would make actual API calls to Google Vision API

const mockProducts = [
  'Leite 1 L',
  'Pão de forma',
  'Arroz 5 kg',
  'Banana 1 kg',
  'Peito de frango 1 kg',
  'Ovos 12 unidades',
  'Tomate 1 kg',
  'Cebola 1 kg',
  'Batata 1 kg',
  'Azeite de oliva 500 ml',
  'Açúcar 1 kg',
  'Sal 1 kg',
  'Café 500 g',
  'Chá 100 sachês',
  'Macarrão 500 g',
  'Queijo 200 g',
  'Iogurte 170 g',
  'Manteiga 200 g',
  'Maçã 1 kg',
  'Laranja 1 kg',
];

export const mockVisionAPI = async (imageUri: string): Promise<string[]> => {
  // Simulate API delay
  await new Promise(resolve => setTimeout(resolve, 1500));
  
  // Return random suggestions from mock products
  const shuffled = [...mockProducts].sort(() => 0.5 - Math.random());
  return shuffled.slice(0, 4); // Return top 4 suggestions
};