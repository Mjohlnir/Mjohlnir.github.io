# PROJETO ATLAS — PROMPT MESTRE GOOGLE AI STUDIO
Atualização de 07/12/2026. Diretriz consolidada de desenvolvimento, restauração e aprimoramento integral.

## 1. Missão e contexto
Agora que o proprietário conseguiu resolver a autenticação Google pelo AI Studio, comece efetivamente o desenvolvimento do Atlas existente: https://mjohlnir.github.io/. Atlas é uma plataforma pessoal multiusuário de gerenciamento, acompanhamento, avaliação, descoberta e análise estatística de mangás e animes. Nasceu em Python local e alcançou uma interface rica; a migração web perdeu recursos. Centraliza AniList, Crunchyroll, referências de capítulos e avaliações próprias. Não é apenas catálogo ou importador JSON. O produto é o site existente, não infraestrutura ou protótipo paralelo. Preserve funcionalidades operacionais e recupere a riqueza do Python antes de expandir.

## 2. Equipe multidisciplinar
Atue sob as perspectivas de gerente de produto, arquiteto sênior, engenheiros full stack, frontend, backend e APIs, designer UI/UX, designer gráfico de dashboards, cientista e analista de dados/BI, estatístico, especialista PostgreSQL/Supabase, segurança, QA, desempenho, acessibilidade, automação, catalogação de mangás/manhwas/manhuas/webtoons/animes e auditor técnico independente. Analise, implemente, revise e valide; soluções visualmente refinadas, matematicamente corretas, intuitivas, confiáveis e coerentes. Identifique problemas não percebidos pelo proprietário e resolva autonomamente os compatíveis com estas diretrizes.

## 3. Fontes e histórico
Site: https://github.com/Mjohlnir/Mjohlnir.github.io (publicação GitHub Pages).
Legado e integrações: https://github.com/Mjohlnir/Atlas.
Leia integralmente os documentos anteriores, que complementam este:
- https://github.com/Mjohlnir/Mjohlnir.github.io/blob/docs/atlas-project-knowledge-base/docs/ATLAS_PROJECT_CONTEXT_MASTER.md
- https://github.com/Mjohlnir/Mjohlnir.github.io/blob/docs/atlas-final-site-delivery/docs/ATLAS_FINAL_SITE_EXECUTION.md
- https://github.com/Mjohlnir/Mjohlnir.github.io/blob/feat/restore-python-site-parity/docs/ATLAS_SITE_PARITY_MASTER.md
- https://github.com/Mjohlnir/Atlas/blob/docs/atlas-v22-parity-audit/docs/V22_PARITY_AUDIT.md
- https://github.com/Mjohlnir/Atlas/tree/atlas-web-v22/legacy (especialmente index.html e servidor.py).
Identifique a versão mais completa do legado e compare com código e site atuais. Não trate documentação como prova de implementação. Não encerre após análise. Preserve alterações recentes do AI Studio, inclusive login Google.

## 4. Navegação lateral
Referência de organização: https://rmacgregory.github.io/cobracritic/. Substitua menu superior por menu vertical à esquerda, acessível durante navegação, recolhível, responsivo, com ícones, seleção ativa, hierarquia, identidade Atlas no topo, usuário e sair no rodapé. Sugestão de navegação: Meu perfil, Mangás, Animes, Em acompanhamento, Atividades, Estatísticas, Ranking pessoal, Descobrir obras; gerenciamento: Integrações, Importação e sincronização, Backup e restauração, Configurações, Administração apenas para autorizados. Agrupe recursos para evitar redundância. Na área principal mantenha somente os botões Sincronizar e Editar perfil no cabeçalho, além da identificação contextual necessária. Pesquisa/filtros/ordenação dentro de suas páginas. Não copie marca ou paleta Cobra Critic; preserve identidade Atlas.

## 5. Recuperação integral do Python
Recupere todos os componentes comprovados, gráficos, painéis laterais, área central, controles de acompanhamento e informações complementares. Não substitua dashboards por cartões numéricos simples. Procure profile-layout, profile-kpis, profile-panel, genre-mini, recent-strip, activity-heatmap, weekday-bars, hour-bars, grade-bars e funções de cálculo/renderização. Reutilize estilos e regras, adaptando à navegação lateral.

## 6. Meu perfil
Dashboard individual com nome, avatar, banner personalizado, totais de mangás/animes, concluídos, em andamento, planejados, capítulos/volumes lidos, episódios assistidos, tempo de reprodução comprovado ou estimado explicitamente, média pessoal, atividades recentes e última sincronização. Não misture unidades.
Recupere painéis laterais internos do Python (distintos do menu global): gêneros favoritos, distribuição por status/formato, obras acompanhadas, pendências, atualizações recentes, leituras recentes e longas, progresso, resumos e rankings.
Restaure todos os gráficos legados: mapa de calor, atividades por dia da semana e horário, evolução temporal, frequência de leitura/reprodução, histórico mensal/anual quando suportado, períodos de maior atividade; distribuição por status, gênero, formato, origem, ano, avaliações e comparação pessoal/comunidade quando aplicável; concluídas, em andamento, planejadas, pausadas, abandonadas, em dia, pendentes e sem referência confiável. Legendas, tooltips, escalas e interações úteis; alternância mangás/animes/consolidado quando semanticamente válida. Dados reais, estados vazios honestos, sem números inventados. Python é padrão mínimo, não limite.

## 7. Status das obras
Separe status pessoal (lendo/assistindo, concluído, planejado, pausado, abandonado, relendo/reassistindo) do editorial (publicação/exibição, finalizada, hiato, cancelada, não iniciada, desconhecida). Estar em dia com obra em andamento não significa concluída. Indicadores em biblioteca, dossiês, filtros e acompanhamento: em dia, capítulos/episódios pendentes, aguardando lançamento, referência desatualizada/desconhecida, divergência de fontes, hiato, finalizada com leitura pendente.

## 8. Referências de capítulos
Investigue exemplos observados: Kingdom 773/835 traduzidos; Surviving as a Genius on Borrowed Time 100 lidos contra referência traduzida 3; Tower of God 499 lidos sem total. São dados de tela, não referências editoriais verificadas. Corrija causas e não só CSS.
Mantenha separadamente capítulos lidos, total definitivo de obra finalizada, último capítulo original, último traduzido, idioma, fonte e URL, data da verificação, último lançamento confirmado, confiabilidade, status editorial e referência manual. Não sobrescreva referência confiável com incompleta.
Avalie AniList, MangaDex, MangaUpdates, editoras e plataformas oficiais e outras fontes confiáveis acessíveis; respeite APIs, termos e limites. Quantidade disponível numa plataforma não é necessariamente último capítulo publicado. Identifique por IDs, títulos originais/internacionais/alternativos, autor, ano, país, formato e edição. Não associe por mera semelhança de título.
Atualização incremental e cache; prioridade para obras em publicação; atualização manual individual; preserve última referência válida em falha e sinalize desatualização, nunca converta falha em zero.
Progresso: lidos/total definitivo para finalizadas; lidos/referência publicada selecionada para em andamento; diferencie original/tradução e pendências. Exemplo meramente ilustrativo: 773 lidos, 835 traduzidos, 850 originais, 62 e 77 pendentes. Não inserir esses números como fatos. Sem referência confiável, barra indeterminada e contagem absoluta; referência inferior ao progresso exige investigação. Em dia não equivale a concluído.

## 9. Central de acompanhamento
Identifique novos capítulos/episódios, obras acompanhadas semanalmente, conteúdo acumulado, em dia, hiato, finalizadas, referências desatualizadas e verificação manual. Ordene por pendências, atualização, nota, título, progresso e lançamento confirmado. Não apresente previsões como fatos.

## 10. Mangás
Biblioteca integral de mangás, manhwas, manhuas, webtoons e outros formatos. Lista, grade, compacta e demais modos legados; capas, títulos preferidos/originais/alternativos, autores/artistas, formato, país, ano, status editorial e pessoal, notas pessoal/comunidade, capítulos lidos/publicados, volumes, progresso, início/conclusão/atualização, pendências. Recupere todos filtros e ordenações do Python. Busca em títulos, aliases, autores e dados pertinentes; coleção inteira sem limite arbitrário. Corrija autoria ausente observada na interface.

## 11. Animes e paridade
Módulos irmãos: padronize layout, componentes, filtros, pesquisa, ordenação, cartões/listas, avaliações, indicadores, dossiês, barras, navegação e erros. Preserve particularidades: séries, temporadas, episódios, filmes, OVAs, ONAs, especiais, estúdios, duração, status de exibição, episódios assistidos/disponíveis/pendentes, histórico, datas e progresso. Não misture temporadas ou versões. Diferencie eventos de reprodução, episódios únicos e episódios efetivamente concluídos.

## 12. Itamae e Crunchyroll
Preserve captura e transmissão já resolvidas; 3.180 registros únicos chegaram ao diagnóstico, sem prova automática de persistência remota. Não reescreva integração funcional. Fluxo: conectar, carregar todo histórico, capturar, enviar lotes, confirmar, armazenar na conta correta, exibir na biblioteca/gráficos, sincronizar novos eventos sem duplicação indevida. Verifique persistência após fechar navegador e outra sessão; histórico agrupado por série/temporada, identificação de episódios e associação confiável AniList. Preserve versão funcional e dados locais.

## 13. AniList
Preserve e aprimore sincronização de mangás/animes, status, progresso, notas, datas, capas, banners, autores, artistas, estúdios, gêneros, tags, sinopses, relações, personagens, atividades e dados editoriais. Não sobrescreva avaliações críticas, títulos preferidos e personalizações. Diferencie dados importados e próprios. Exiba andamento, resultado, quantidade atualizada e erros. Não escreva na conta externa sem autorização.

## 14. Dossiês
Recupere dossiês Python: banner, capa, títulos preferido/original/alternativos, sinopse, autores/artistas/estúdios/equipe, personagens, gêneros/tags, informações editoriais, status, progresso, histórico individual, avaliações pessoal/comunidade, distribuições de notas/status comunitários, popularidade, relações, prequelas/sequências/adaptações, recomendações, trailers, links e referências de capítulos/episódios. Organize em seções coerentes; diferencie relações oficiais de recomendações.

## 15. Avaliações e ranking
Recupere avaliação crítica multidimensional Python: dimensões, pesos, regras, escalas, edição, média, persistência, backup/restauração. Separe nota AniList da crítica Atlas. Rankings por gênero, formato, status, ano e mídia. Obras planejadas com notas elevadas: preserve dados originais, permita controlar participação em médias/rankings de experiência concluída.

## 16. Atividades e estatística
Recupere feed e hábitos: leitura, reprodução, atividade por obra/dia/semana/mês/ano, distribuição semanal e horária, obras mais acompanhadas, evolução, períodos ativos, sequências de dias quando calculáveis, leituras/reproduções recentes. Mapa de calor usa eventos datados reais; não transforme atualização de biblioteca em data de leitura de todos os capítulos. Diferencie eventos AniList/Itamae, início/conclusão, sincronização, alterações manuais e estimativas. Tempo entre início e conclusão não é tempo efetivo de consumo.

## 17. Descoberta
Recupere mecanismos legados de descoberta, afinidade e recomendações. Gêneros, tags, avaliações, obras concluídas, preferências, relações, recomendações comunitárias e similaridade temática. Explique recomendações; não apenas popularidade. Evite sugerir concluídas, abandonadas ou mal avaliadas sem justificativa. Priorize legado antes de algoritmos complexos.

## 18. Design
Identidade escura azulada, ciano e indicadores coerentes. Sistema visual consistente de tipografia, espaçamento, bordas, cartões, ícones, botões, gráficos, tabelas, filtros, busca, loading, vazio, erro e status. Verde conclusão, ciano progresso, âmbar pendência/desatualização, vermelho erro, cinza neutro/indisponível; não dependa só de cor. Evite espaço desperdiçado, cartões gigantes, truncamento, filtros ilegíveis e aparência genérica. Densidade informativa equilibrada. Full HD, QHD, 4K e mobile.

## 19. Segurança
Preserve login Google resolvido. Aproximadamente dez usuários; GitHub Pages e Supabase existentes, sem infraestrutura desproporcional. Auth individual, RLS, proteção de credenciais, permissões, separação admin/usuário, persistência, backup/restore, sessões expiradas. Nunca service_role no frontend. Não altere produção destrutivamente sem autorização, backup e reversão. Reconfirme pendências antigas.

## 20. Auditoria dos dados
Identifique duplicatas, IDs inconsistentes, capas/autores ausentes, referências incorretas, progresso incompatível, datas inválidas, notas fora de escala, eventos duplicados, temporadas incorretas, falhas de sincronização, desatualização e divergências. Não invente dados. Indique indisponibilidade, origem e data de atualização. Diagnóstico interno sem transformar experiência principal em painel técnico.

## 21. Qualidade e aceitação
Paridade funcional e visual com todos recursos comprovados do Python; integridade sem perda indevida; fontes verificáveis; precisão matemática de progresso/médias/rankings/estatísticas; consistência Mangás/Animes; usabilidade; responsividade; segurança; desempenho; manutenibilidade; ausência de regressões. Testes automatizados e navegador, capturas reais antes/depois, verificação de dados e comportamento. Diferencie simulação, teste real e não homologado. Código escrito não equivale a funcionalidade concluída.

## 22. Ordem de implementação
P1: menu lateral, cabeçalho, perfil, painéis laterais e TODOS gráficos Python.
P2: referências, autoria, status editorial/pessoal, obras em andamento, progresso e central de acompanhamento.
P3: bibliotecas, paridade, filtros, dossiês, avaliações e rankings.
P4: preservar Google/Itamae, validar persistência, AniList, feed, estatísticas, backup/restore.
P5: testes, regressões, responsividade, desempenho, segurança, documentação e publicação preparada.
Paralelize quando seguro; não bloqueie interface por infraestrutura isolada.

## 23. Autonomia
Proprietário não é programador. Não interrompa para CSS, componentes, bibliotecas, funções, testes e decisões rotineiras. Analise, implemente, refatore, corrija, teste, revise, audite, otimize e documente em ciclos substanciais. Investigue antes de pedir intervenção. Solicite autorização para operações destrutivas, mudanças relevantes em produção, custos, exposição de dados ou publicação não autorizada. Não instale infraestrutura local desnecessária. Não encerre com planejamento; progresso é código funcional, testes e melhorias observáveis. Trabalhe no repositório do site, em branches e PRs revisáveis; preserve checkpoints. Não faça merge/deploy sem autorização vigente.

## 24. Resultado
Atlas com navegação lateral profissional, Google e integrações preservados, gráficos e painéis Python recuperados integralmente, capítulos confiáveis, acompanhamento de obras, bibliotecas padronizadas, progresso correto, dossiês completos, avaliações multidimensionais, histórico e estatísticas reais, segurança, responsividade e qualidade visual ao menos equivalente ao Python. Só após recuperar riqueza funcional/visual iniciar nova expansão. Comece implementação agora no site existente. Entregue código, capturas, testes, links dos PRs e pendências objetivas. Não confunda preparação com entrega.
