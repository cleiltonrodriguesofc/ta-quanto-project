-- Execute a consulta primeiro e confirme a cidade de cada registro.
SELECT id, name, address, city_key FROM supermarkets ORDER BY name;

-- Apenas nomes conhecidos, únicos globalmente, ainda sem cidade.
-- Não altera preços, IDs ou supermercados de outras cidades.
UPDATE supermarkets
SET city_key = 'buriticupu:MA',
    city_name = 'Buriticupu',
    state_code = 'MA',
    municipality_code = '2102325'
WHERE city_key IS NULL
  AND lower(trim(name)) IN (
    'atacadão das frutas', 'comercial johnattan', 'depósito vale buriti',
    'mateus supermercados', 'mercadinho jb'
  )
  AND (
    SELECT count(*) FROM supermarkets AS s
    WHERE lower(trim(s.name)) = lower(trim(supermarkets.name))
  ) = 1
RETURNING id, name, city_name, state_code;
