# Auditoria d'interfície — Punt i Coma ;

11 de desembre de 2026 · mida de mòbil (375×812) al navegador, sense sessió iniciada.
No s'ha provat en un iPhone real ni amb un compte: tot el que demana sessió només s'ha comprovat fins a la pantalla d'accés.

## Resultat per pantalla

### Notícies (`01-feed.jpg`, `07-mode-clar.jpg`)
| Control | Resultat |
|---|---|
| 11 pestanyes de categoria | Canvien títol i subtítol. «Ciència i tecnologia» i «Medi ambient» estan buides (missatge correcte). |
| Targeta → obre el detall | Funciona |
| Guarda (targeta) | Demana sessió |
| Opcions (···) | Obre el menú contextual amb 13 accions |

### Menú contextual
| Acció | Resultat |
|---|---|
| Obre la notícia, Consulta Tallafocs, Consulta les fonts | Obren el detall al lloc corresponent |
| Pregunta a l'Agent | Passa a la pestanya Agent |
| Veure al mapa | Només apareix si la notícia té ubicació (correcte) |
| Escolta la notícia, Informa d'un error | Demanen sessió |
| Mostra més / menys similar, Oculta | Funcionen sense sessió, amb avís |
| Copia l'enllaç | Sense avís quan el navegador ho bloqueja → **arreglat** (ara avisa) |
| Comparteix | Obre el full natiu de compartir; no verificable aquí |

### Detall i Tallafocs (`05-tallafocs.jpg`)
| Control | Resultat |
|---|---|
| Torna, enllaços a les fonts | Funcionen |
| Escolta, Guarda, valoracions, Informa d'un error, Torna a analitzar | Demanen sessió |
| Afirmacions desplegables | Funcionen |
| Capçalera de Tallafocs | Ratlla que travessava el títol → **arreglat** |
| Estadístiques | «1 Espurnes» → **arreglat** (singular) |

### Mapa (`02`, `03`, `04`)
| Control | Resultat |
|---|---|
| Cerca d'ubicació | Funciona |
| Filtres de període i tema | Desalineats i fletxa enganxada → **arreglat** |
| Recompte vs punts visibles | Notícies apilades al mateix punt es veien com un sol punt → **arreglat**: sempre mostren el nombre |
| Clic a un grup | Llista les notícies; «Obre» i «Tallafocs» funcionen |
| Ubica'm | No provat (demana permís del sistema) |

### Agent
| Control | Resultat |
|---|---|
| Suggeriments | Omplen la caixa de text |
| Mode Tallafocs | S'activa i es marca |
| Converses, Dicta, Envia | Demanen sessió |
| Adjunta | Obre el selector de fitxers |

### Menú i Perfil (`06-menu.jpg`, `08-perfil.jpg`)
Totes les opcions responen. Canvi de tema clar/fosc/automàtic correcte.

## Què millorar (per prioritat)

1. **Massa coses darrere del registre.** Escoltar una notícia, valorar-la o fer una pregunta a l'Agent demanen compte. Proposta: deixar escoltar i 1–2 preguntes a l'Agent sense sessió.
2. **Fotos.** 91 de 137 notícies no en tenen: són les de la càrrega històrica, que només guarda l'enllaç de Google News. Cal una font d'articles antics amb enllaç directe al mitjà (sitemaps).
3. **«Verificació no concloent»** en moltes notícies antigues: les fonts només aporten el titular i ALIA no pot confirmar gaire. Millora amb textos complets dels articles.
4. **Categories buides** (Ciència, Medi ambient): amagar la pestanya quan no hi ha notícies.
5. **Menú contextual llarg** (13 accions): agrupar «més / menys similar / oculta» en un segon nivell.
6. **Enllaços-logo sense nom accessible** a les fonts de Tallafocs (lectors de pantalla).
7. **Informes de Tallafocs antics** amb conclusions massa llargues; els nous ja surten curts.
8. **Proves pendents**: iPhone real (barra inferior, pulsació llarga, instal·lació) i tots els fluxos amb sessió.
