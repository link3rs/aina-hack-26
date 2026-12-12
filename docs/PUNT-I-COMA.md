# Punt i Coma ;

**La informació, a prova de foc.**

Punt i Coma és una aplicació en català per descobrir, contrastar i investigar l'actualitat. Agrupa el que publiquen desenes de mitjans sobre un mateix fet, comprova què coincideix i què no, i dona a cada persona les eines per valorar-ho. No diu què s'ha de pensar.

S'obre a **veu.link3rs.com** i es pot instal·lar a l'iPhone o a l'Android com una app (Compartir → Afegir a la pantalla d'inici). Tota la intel·ligència artificial surt dels models de l'AINA Hack 2026 del BSC, amb una sola excepció indicada més avall.

---

## 1. La idea en tres regles

1. **Tres fonts o res.** Una notícia només es publica quan l'han explicat com a mínim tres mitjans independents. Dos diaris del mateix grup editorial, o dos teletips de la mateixa agència, compten com un de sol. És un requisit per publicar, no una garantia de veritat.
2. **Verificació a la vista.** Cada notícia passa per Tallafocs, que mostra quines afirmacions ha comprovat, amb quines fonts i què ha trobat. No hi ha cap puntuació de veracitat.
3. **El criteri és de qui llegeix.** La personalització tria temes; mai canvia les conclusions de les verificacions.

---

## 2. Com es mou l'app

- **Barra inferior**: Notícies, Mapa, Agent i Perfil.
- **Capçalera**: el nom i un menú (les tres ratlles) amb les seccions, l'aparença (clar, fosc o automàtic), Preferències i «Informa d'un error».
- Cada secció recorda on eres: la posició del feed, la vista del mapa i la conversa oberta.
- La primera vegada hi ha una benvinguda de tres passos (interessos, aparença i ubicació) que es pot ometre.

---

## 3. Notícies

El feed de l'actualitat, agrupada per fets.

**A dalt**, les categories: Tot, Per a tu, Política, Societat, Economia, Internacional, Cultura, Esports, Ciència i tecnologia, Medi ambient, Salut, Successos i, al final, **Positives :)** en groc. El títol gran canvia amb la categoria.

**Cada notícia mostra**:
- Titular i resum escrits a partir de totes les fonts.
- Foto principal, amb el crèdit del mitjà.
- Categoria, data i lloc.
- Nombre de fonts independents.
- Estat de verificació i, a part, quantes Espurnes té.

**Positives :)** recull les bones notícies: un avenç, un èxit, una millora, una celebració. Les tria el model CatDecide, notícia per notícia.

**Per a tu** fa servir els interessos triats i el que s'ha marcat com a «més» o «menys» contingut similar.

**Actualització**: el feed es refresca sol cada minut i en tornar a l'app. Estirant cap avall es força, i diu quantes notícies noves hi ha.

### Menú contextual (pulsació llarga)

Mantenint el dit sobre una notícia (o amb clic dret a l'ordinador) s'obre un menú amb: obrir, guardar, activar Tallafocs, veure les Espurnes, preguntar a l'Agent, veure les fonts originals, veure al mapa, escoltar-la, compartir, copiar l'enllaç, mostrar-ne més o menys de semblants, ocultar-la i informar d'un error.

---

## 4. La notícia per dins

- **Foto fins a dalt**, que es fon amb el fons.
- **Resum** multi-font.
- **Fonts**: una fila amb els logos dels mitjans; el botó «Mostra» desplega la llista, font per font, amb l'enllaç a cada article.
- **Tallafocs**: l'informe de verificació (vegeu el punt següent).
- **Historial**: quan es va publicar, quan s'hi van afegir fonts, quan es va verificar o corregir.
- **Accions**: guardar, compartir, escoltar-la en veu catalana, preguntar a l'Agent, veure-la al mapa, valorar si ha estat útil i informar d'un error.

---

## 5. Tallafocs

El sistema de verificació. Per a cada notícia:

1. N'extreu les afirmacions que es poden comprovar.
2. Busca fonts independents per a cadascuna.
3. Diu què ha trobat: confirmada, no confirmada, contradita.
4. Escriu una conclusió curta.

L'informe mostra quatre xifres: **afirmacions, confirmades, sense confirmar i Espurnes**, i la llista de fonts consultades amb el logo de cada mitjà. Cada verificació té versió i data; quan arriben fonts noves es pot tornar a fer.

**Estats possibles**: sense verificar, en curs, verificada, verificada amb Espurnes, verificació no concloent.

Es pot activar des d'una notícia o des de l'Agent, i mentre treballa es veu el progrés en directe.

---

## 6. Espurnes

Els punts conflictius que Tallafocs detecta. Només ho són els casos amb evidència:

- Contradicció entre fonts.
- Afirmació refutada.
- Dada incorrecta o desactualitzada.
- Informació descontextualitzada.
- Omissió rellevant.
- Titular que no es correspon amb el contingut.

Una afirmació que simplement no s'ha pogut confirmar **no** és una Espurna: queda a la llista d'afirmacions com a «sense confirmar».

Cada Espurna mostra l'afirmació original, l'explicació, les evidències i els enllaços. Es pot informar d'un error o aportar-hi evidència, sense necessitat de compte.

---

## 7. Mapa

Un atles de l'actualitat.

- **Cada punt és una notícia.** Si diverses comparteixen exactament el mateix lloc (per exemple, el Parlament), surt un sol cercle més gran amb el número.
- **De lluny**, les zones amb moltes notícies s'agrupen en un número; en acostar-s'hi s'obren.
- **Filtres**: període (24 hores, 3 dies, 7 dies) i tema.
- **Cerca** per lloc.
- **La teva ubicació**, si es dona permís, és una rodona blava.
- En tocar un punt s'obre una previsualització amb accés al detall.

**Com se situa una notícia**: el model ALIA llegeix les fonts i diu el lloc més concret que hi surt (un edifici, un carrer, un municipi). Un servei de cartografia en dona les coordenades. Si les fonts només diuen el municipi, es busca una segona vegada amb el text complet. Quan diverses notícies només tenen el municipi, es reparteixen a prop del centre perquè no es tapin.

---

## 8. Agent

Un assistent d'investigació amb el qual es parla. El títol de la pantalla va canviant: «Què has sentit?», «Amb què et puc ajudar?», «Contrasta qualsevol informació.»

### Què se li pot donar

- **Text**: una pregunta, un rumor, un enllaç.
- **Veu**: amb el micròfon; el que es diu es transcriu i apareix a la caixa per revisar-ho abans d'enviar. L'àudio no es desa.
- **Una foto**, feta al moment o de la galeria: una captura d'un missatge, un titular, un cartell, una escena.
- **Un document**: PDF o DOCX.

Funciona sense compte (amb un límit diari). Amb compte, les converses queden a l'historial.

### Què fa amb cada cosa

**Si vols saber si una cosa és certa**
1. Entén què es vol comprovar.
2. Escriu les cerques: en català, en castellà, només amb els noms propis, i una de neutra per trobar la dada correcta.
3. Busca a la premsa en els dos idiomes, a les notícies de l'app i a la Viquipèdia.
4. Descarta els resultats que parlen d'una altra cosa.
5. Llegeix el text sencer dels articles que queden.
6. Respon amb un veredicte a dalt («Les fonts ho confirmen», «Les fonts ho desmenteixen» o «Cap font ho publica») i, a sota, **la dada correcta**: què diuen exactament les fonts, amb xifres, dates i citacions, i on es pot comprovar.

Exemple: a «Trump té 103 anys?» respon que les fonts ho desmenteixen, que va néixer el 14 de juny de 1946 i que en té 80.

Quan no troba res, ho diu així: cap mitjà ni font oficial ho publica i té l'aparença d'un rumor. No afirma que sigui fals amb certesa.

**Si fas una pregunta sobre l'actualitat**: la resposta directa primer, després els fets en ordre amb citacions, i al final què no se sap encara.

**Si li parles a ell** («què pots fer?», «això es grava?»): respon directament, sense cercar.

**Mode Tallafocs**: un botó a la caixa d'escriptura que fa la investigació a fons, afirmació per afirmació. Triga aproximadament un minut.

### Seguiments: el que has vist i encara no és notícia

Si expliques una cosa que has presenciat tu («he vist un incendi direcció a l'aeroport») i encara no hi ha cap notícia:

1. T'ho diu, i et recorda el 112 si pot ser una emergència.
2. T'ofereix el botó **«Avisa'm quan se sàpiga»**.
3. Ho torna a buscar al cap de **3, 6, 9, 24 i 48 hores**.
4. Quan una notícia ho explica, en fa un resum amb les fonts i t'avisa. Si passen 48 hores sense res, tanca el seguiment dient que cap mitjà n'ha publicat res.

Els seguiments es veuen a la pantalla de l'Agent. L'avís arriba com a notificació si l'app està instal·lada i s'ha donat permís; si no, es veu en obrir-la.

### A cada resposta

Es poden obrir les fonts sense sortir de la conversa, escoltar-la, copiar-la, compartir-la, regenerar-la, valorar-la i informar d'un error.

---

## 9. Perfil

- **Compte**: registre amb correu i contrasenya (s'hi entra directament), inici de sessió i recuperació de contrasenya.
- **Guardats**: les notícies desades, amb cercador i col·leccions.
- **Converses**: l'historial de l'Agent.
- **Notificacions**.
- **Preferències**: interessos, aparença, ubicació i quins avisos es volen rebre.
- **Privacitat**: l'arxiu, les converses, els documents i els informes només són accessibles des del propi compte.
- Tancar la sessió i eliminar el compte.

---

## 10. Informar d'un error

Disponible a les notícies, als informes de Tallafocs, a cada Espurna, a les respostes de l'Agent i al menú. Es tria el tipus (informació incorrecta, font poc fiable, error de verificació, desactualitzada, falta de context, traducció, ubicació, duplicada, contingut inadequat, problema tècnic o altres) i s'hi pot afegir una explicació i enllaços.

Els informes passen per revisió (rebut, pendent, en revisió, resolt o descartat). Poden provocar una nova verificació, però no canvien cap conclusió sense que algú revisi les evidències.

---

## 11. Què passa per darrere

Un procés independent treballa sense parar, encara que ningú tingui l'app oberta. Cada cinc minuts:

1. **Llegeix** els canals RSS de 49 mitjans: catalans, locals i comarcals, estatals i internacionals.
2. **Tradueix** al català els titulars en anglès, francès, alemany, italià i portuguès.
3. **Agrupa** els articles que parlen del mateix fet.
4. **Comprova** que cada article del grup parla realment del mateix fet.
5. **Compta** les fonts independents i publica només amb tres o més.
6. **Escriu** el titular i el resum, i en tria la categoria.
7. **Situa** la notícia al mapa.
8. **Busca** la foto i el text complet a la pàgina original.
9. **Marca** les notícies positives.
10. **Verifica** amb Tallafocs i genera les Espurnes.
11. **Revisa** els seguiments dels usuaris que toquen.

Per omplir dies enrere hi ha una càrrega històrica que fa el mateix recorregut en paral·lel.

---

## 12. Els models

| Model | Què fa a l'app |
|---|---|
| **ALIA 40B** | Titulars, resums, categoria, ubicació, anàlisi de Tallafocs, cerques de l'Agent |
| **Prelude 9B** | Redacta les respostes de l'Agent |
| **CatDecide-1** | Decisions: mateix fet o no, notícia positiva, intenció del missatge, rellevància d'una font, veredicte d'un rumor |
| **SalamandraTA 7B** | Traducció de fonts internacionals |
| **Whisper Large v3 CA** | Transcripció de la veu |
| **Matxa TTS v2** | Lectura en veu catalana |

**L'única excepció**: les fotos que s'envien a l'Agent les descriu Gemini, de Google, perquè cap model de l'AINA Hack entén imatges. L'app ho avisa, i no desa les fotos.

Les eines que no són IA: lectura de RSS, cerca de premsa, Viquipèdia, lectura de pàgines i cartografia.

---

## 13. Tecnologia

- **App**: React, TypeScript, Vite, Tailwind, Motion i MapLibre. És una PWA instal·lable.
- **Servidor**: Node amb Hono, a DigitalOcean, en dos processos (web i worker).
- **Dades**: Supabase (PostgreSQL amb PostGIS, autenticació, emmagatzematge, temps real i seguretat per files).
- **Claus**: totes al servidor; cap arriba al navegador.
- **Administració**: un panell a part (`/admin`) per a fonts, notícies, informes, verificacions i estat dels models.

---

## 14. Disseny

Minimalista, industrial i editorial, d'inspiració suïssa. Tipografia Alte Haas Grotesk, paleta monocroma i un taronja incandescent com a únic accent, vinculat al foc de Tallafocs i les Espurnes. Mode clar, fosc i automàtic. Animacions curtes i funcionals, i respecte per la preferència de moviment reduït.

---

## 15. Límits coneguts

- **L'Agent busca a la premsa i a la Viquipèdia, no a tota la web.** No arriba a pàgines oficials que cap mitjà hagi recollit.
- **Quota dels models**: 60 peticions per minut per a tot. Amb molts usuaris alhora, l'Agent pot fer esperar.
- **Tres fonts**: moltes notícies locals es queden a l'espera perquè només les expliquen un o dos mitjans.
- **Ubicació**: quan el lloc és la seu d'una entitat i no on passa literalment el fet, és una aproximació.
- **Els models s'equivoquen.** Per això totes les respostes porten les fonts al costat.

---

*Fet per ©Link3rs a l'Aina Hack 2026.*
