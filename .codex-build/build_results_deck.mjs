import fs from 'node:fs/promises';
import path from 'node:path';
import { Presentation, PresentationFile } from 'file:///C:/Users/akihi/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/@oai/artifact-tool/dist/artifact_tool.mjs';
import sharp from 'file:///C:/Users/akihi/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/sharp/dist/index.mjs';

const workspaceDir = 'C:/Users/akihi/Documents/nestjs-backend';
const buildDir = path.join(workspaceDir, '.codex-build');
const slideDir = path.join(buildDir, 'toflapages');
const reportDir = path.join(buildDir, 'report-pages');
const cropDir = path.join(buildDir, 'figure-crops');
const rawFigureDir = path.join(buildDir, 'raw-figures');
const outputDir = path.join(workspaceDir, 'output');
const draftPath = path.join(buildDir, 'TOFLA_with_results_draft.pptx');

async function bytes(file) {
  const b = await fs.readFile(file);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
}

async function addImage(slide, file, position, fit = 'cover') {
  slide.images.add({
    blob: await bytes(file), contentType: 'image/png', alt: path.basename(file),
    fit, position,
  });
}

function textBox(slide, text, position, style) {
  const box = slide.shapes.add({
    geometry: 'textbox', position, fill: 'none',
    line: { style: 'solid', fill: 'none', width: 0 },
  });
  box.text = text;
  box.text.style = style;
  return box;
}

function addResultFrame(slide, title, subtitle = '') {
  // Retain the original presentation's colour language and left navigation.
  slide.background.fill = '#fff4bb';
  const left = slide.shapes.add({
    geometry: 'rect', position: { left: 0, top: 0, width: 220, height: 720 },
    fill: '#09065d', line: { style: 'solid', fill: '#09065d', width: 0 },
  });
  textBox(slide, 'Résultats', { left: 30, top: 270, width: 165, height: 70 },
    { fontFamily: 'Georgia', fontSize: 26, color: '#ffffff', bold: true, align: 'center' });
  textBox(slide, 'Étude\nexpérimentale', { left: 26, top: 110, width: 170, height: 72 },
    { fontFamily: 'Georgia', fontSize: 21, color: '#ffffff', align: 'center' });
  textBox(slide, 'Conclusion', { left: 30, top: 435, width: 165, height: 40 },
    { fontFamily: 'Georgia', fontSize: 21, color: '#ffffff', align: 'center' });
  textBox(slide, title, { left: 270, top: 30, width: 900, height: 58 },
    { fontFamily: 'Georgia', fontSize: 33, color: '#151515', bold: true });
  if (subtitle) textBox(slide, subtitle, { left: 273, top: 88, width: 880, height: 30 },
    { fontFamily: 'Arial', fontSize: 17, color: '#252525' });
}

const figures = [
  [1, 76, 'Chauffe-eau solaire - essai du 1er juin 2026', 'T_Mur atteint environ 86 °C, puis T_h progresse avec un décalage lié au stockage.'],
  [2, 77, 'Chauffe-eau solaire - essai du 2 juin 2026', 'Meilleure journée de la campagne : T_Mur atteint environ 94 °C vers 14 h.'],
  [3, 78, 'Chauffe-eau solaire - essai du 3 juin 2026', 'La hausse tardive de T_h suggère une intensification de la circulation par thermosiphon.'],
  [4, 79, 'Chauffe-eau solaire - essai du 5 juin 2026', 'La température haute du réservoir atteint environ 56 °C avec une stratification modérée.'],
  [5, 80, 'Chauffe-eau solaire - essai du 8 juin 2026', 'Journée défavorable : T_Mur reste proche de 53 °C, ce qui limite le réchauffement du réservoir.'],
  [6, 81, 'Chauffe-eau solaire - essai du 9 juin 2026', 'Un ensoleillement prolongé permet à T_h d’atteindre environ 59 °C.'],
  [7, 82, 'Chauffe-eau solaire - essai du 10 juin 2026', 'T_h atteint près de 60 °C, avec une évolution régulière des températures du réservoir.'],
  [8, 83, 'Chauffe-eau solaire - essai du 12 juin 2026', 'La baisse du rayonnement en fin de journée rapproche progressivement T_h et T_b.'],
  [9, 86, 'Mur Trombe - essai du 1er juin 2026', 'La paroi atteint environ 68 °C, avec un écart T_h - T_b proche de 5 °C.'],
  [10, 87, 'Mur Trombe - essai du 2 juin 2026', 'La paroi atteint environ 69,5 °C sous un ensoleillement favorable.'],
  [11, 88, 'Mur Trombe - essai du 3 juin 2026', 'Une température ambiante élevée réduit le gradient moteur de la convection naturelle.'],
  [12, 89, 'Mur Trombe - essai du 5 juin 2026', 'Les températures aux orifices restent proches, conformément au fonctionnement en flux d’air.'],
  [13, 90, 'Mur Trombe - essai du 8 juin 2026', 'Les conditions météo défavorables limitent T_Mur à environ 51 °C.'],
  [14, 91, 'Mur Trombe - essai du 9 juin 2026', 'La paroi atteint environ 69,5 °C, parmi les meilleures valeurs de la campagne.'],
  [15, 92, 'Mur Trombe - essai du 10 juin 2026', 'L’écart T_h - T_b reste très faible, environ 1 °C au pic.'],
  [16, 93, 'Mur Trombe - essai du 12 juin 2026', 'Le profil de paroi décroît régulièrement après le maximum proche de 65 °C.'],
  [17, 97, 'Conditions météorologiques - 1er juin 2026', 'Les variations du rayonnement et du vent influencent les échanges convectifs du système.'],
  [18, 98, 'Conditions météorologiques - 2 juin 2026', 'Le rayonnement augmente jusqu’en début d’après-midi, tandis que le vent fluctue.'],
  [19, 99, 'Conditions météorologiques - 3 juin 2026', 'Les profils confirment la répétabilité des tendances observées durant la campagne.'],
];

async function main() {
  await fs.mkdir(cropDir, { recursive: true });
  await fs.mkdir(outputDir, { recursive: true });
  // Preserve the chart images extracted from the report without altering their values or labels.
  for (const [number] of figures) {
    const input = path.join(rawFigureDir, `figure-${String(number).padStart(2, '0')}.bin`);
    const out = path.join(cropDir, `figure-${String(number).padStart(2, '0')}.png`);
    await sharp(input).png().toFile(out);
  }

  const presentation = Presentation.create({ slideSize: { width: 1280, height: 720 } });
  // The supplied presentation is PDF-only, so the original 40 pages are faithfully preserved as slide images.
  for (let page = 1; page <= 40; page++) {
    const slide = presentation.slides.add();
    await addImage(slide, path.join(slideDir, `slide-${String(page).padStart(2, '0')}.png`),
      { left: 0, top: 0, width: 1280, height: 720 });
  }

  let slide = presentation.slides.add();
  addResultFrame(slide, 'Résultats et discussion', 'Campagne expérimentale du 1er au 12 juin 2026');
  textBox(slide, 'Deux systèmes testés en parallèle', { left: 290, top: 170, width: 760, height: 55 },
    { fontFamily: 'Georgia', fontSize: 30, bold: true, color: '#09065d', align: 'center' });
  textBox(slide, 'Chauffe-eau solaire : stockage d’eau chaude par thermosiphon\nMur Trombe : transfert de chaleur à l’air par convection naturelle\nGrandeurs suivies : T_amb, T_b, T_h, T_Mur, rayonnement et vent',
    { left: 330, top: 270, width: 680, height: 200 },
    { fontFamily: 'Arial', fontSize: 23, color: '#1f1f1f', align: 'center' });

  for (const [number, , title, takeaway] of figures) {
    slide = presentation.slides.add();
    addResultFrame(slide, title, `Figure ${number} du rapport expérimental`);
    await addImage(slide, path.join(cropDir, `figure-${String(number).padStart(2, '0')}.png`),
      { left: 290, top: 132, width: 815, height: 470 }, 'contain');
    const band = slide.shapes.add({ geometry: 'roundRect', position: { left: 270, top: 620, width: 890, height: 67 }, fill: '#09065d', line: { style: 'solid', fill: '#09065d', width: 0 }, borderRadius: 'rounded-lg' });
    textBox(slide, takeaway, { left: 300, top: 634, width: 830, height: 38 },
      { fontFamily: 'Arial', fontSize: 18, color: '#ffffff', align: 'center' });
  }

  slide = presentation.slides.add();
  addResultFrame(slide, 'Discussion comparative', 'Interprétation des réponses thermiques observées');
  textBox(slide, 'Chauffe-eau solaire', { left: 300, top: 175, width: 350, height: 44 }, { fontFamily: 'Georgia', fontSize: 27, bold: true, color: '#09065d', align: 'center' });
  textBox(slide, 'T_Mur : 53 à 94 °C\nT_h : jusqu’à 60 °C\nÉcart T_h - T_b : jusqu’à 15 °C\nLa stratification stocke la chaleur dans le réservoir.', { left: 295, top: 245, width: 370, height: 200 }, { fontFamily: 'Arial', fontSize: 20, color: '#1f1f1f', align: 'center' });
  textBox(slide, 'Mur Trombe', { left: 760, top: 175, width: 350, height: 44 }, { fontFamily: 'Georgia', fontSize: 27, bold: true, color: '#09065d', align: 'center' });
  textBox(slide, 'T_Mur : 51 à 69,5 °C\nÉcart T_h - T_b : 1 à 5 °C\nLa lame d’air assure un transfert direct, avec peu d’accumulation.\nLe potentiel du système est attendu surtout en hiver.', { left: 750, top: 245, width: 370, height: 200 }, { fontFamily: 'Arial', fontSize: 20, color: '#1f1f1f', align: 'center' });
  textBox(slide, 'Le rayonnement solaire augmente les températures, tandis que le vent renforce les pertes convectives.', { left: 310, top: 545, width: 800, height: 55 }, { fontFamily: 'Arial', fontSize: 24, bold: true, color: '#09065d', align: 'center' });

  slide = presentation.slides.add();
  addResultFrame(slide, 'Conclusion des résultats', 'Synthèse de la campagne estivale à Gabès');
  textBox(slide, 'Le chauffe-eau solaire répond efficacement au besoin d’eau chaude en été.\n\nLe mur Trombe absorbe le rayonnement et réchauffe l’air, mais son intérêt énergétique principal concerne le chauffage hivernal.\n\nAssocier les deux systèmes permet de valoriser le potentiel solaire sur l’ensemble de l’année.',
    { left: 310, top: 200, width: 800, height: 270 }, { fontFamily: 'Arial', fontSize: 25, color: '#1f1f1f', align: 'center' });

  await (await PresentationFile.exportPptx(presentation)).save(draftPath);
  console.log(draftPath);
}

main().catch(error => { console.error(error); process.exitCode = 1; });
