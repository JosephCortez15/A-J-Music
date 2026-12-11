# Audio de las canciones

Cada archivo `trk_XXX.mp3` es una pista instrumental **propia**, sintetizada por
código para este proyecto (sin derechos de terceros). Dura entre 25 y 48 s y el
reproductor la repite en bucle hasta completar la `duracion_seg` de la canción.

El catálogo de MongoDB guarda la ruta en el campo `audio_url`
(por ejemplo `"/audio/trk_001.mp3"`).

## Reemplazar por música real libre de derechos
1. Descarga un MP3 de Pixabay Music o Free Music Archive (licencia libre).
2. Renómbralo con el id de la canción (por ejemplo `trk_003.mp3`) y reemplaza el archivo.
3. Si el archivo dura 90 s o más, el reproductor usa su duración real y no lo repite.
