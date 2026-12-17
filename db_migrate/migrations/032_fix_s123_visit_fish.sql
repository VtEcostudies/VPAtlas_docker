-- =============================================================================
-- 032_fix_s123_visit_fish.sql
-- =============================================================================
-- Corrects visitFish ("Were fish observed?") on visits imported from the
-- Survey123 VPVisit form (service_b9c42b1cd7994b3a80ff4a57806b96b9).
--
-- WHY
--   K. Tolan (Project Priorities 2025-27): "Fish? question binary data not
--   handled correctly." Survey123 sends the answer as text: 'true'/'false'
--   (some older submissions 'No'), or nothing when the question was skipped.
--   * Until 2026-02-23 the import converted it with !!value, so every
--     non-empty answer, 'false' and 'No' included, was stored as TRUE. On prod
--     data that's 33 visits recorded as "fish present" whose observer
--     answered No.
--   * Since then a skipped question has been stored as FALSE, a "No" the
--     observer never gave (209 visits on prod data).
--   The import now reads the answer as true, false or NULL
--   (vpUtil/vpS123.service.js s123Bool), and this migration repairs what was
--   already stored.
--
-- HOW
--   The two lists below are the Survey123 submissions' own answers, read from
--   the service on 2026-12-16 and matched on visitGlobalId. A row changes only
--   while it still holds the value the faulty import wrote:
--     answered No  and stored TRUE  -> FALSE
--     not answered and stored FALSE -> NULL
--   Visits imported from the retired 2022 Survey123 service
--   (service_71386df693ec4db8868d7a7c64c50761) can't be checked -- that
--   service no longer exists -- and are left as they are.
--
-- Survey123 objectids are given for reference only.
-- Idempotent: a second run changes nothing.
-- =============================================================================

-- Answered "No" (or 'false'): 135 submissions.
UPDATE vpvisit v SET "visitFish" = FALSE
FROM (VALUES
  ('a2b96900-3a24-460f-adf1-fd2f01998dd1'::uuid),  -- objectid 128
  ('3e470134-b35e-4bac-92fc-f359cc064b72'::uuid),  -- objectid 129
  ('2987361a-f4ad-4a06-a30b-62ddf7f1096d'::uuid),  -- objectid 130
  ('cf648366-ba19-470f-9dea-2e3ee6ab23e0'::uuid),  -- objectid 131
  ('34088588-298d-4760-a7f8-63a9de41e481'::uuid),  -- objectid 133
  ('6bbdfe8c-2d22-4722-80b1-615dcf3bf448'::uuid),  -- objectid 134
  ('24ad5bf6-cf23-4706-bcd1-750b87145dec'::uuid),  -- objectid 135
  ('7b67fb43-d5bd-4710-8dac-6964e5c11892'::uuid),  -- objectid 136
  ('cf6e46d8-87c2-4086-a7a8-5ce59fb1cc9e'::uuid),  -- objectid 137
  ('c953dca4-8a7c-42d3-8ae7-b99964c1d352'::uuid),  -- objectid 190
  ('22eb64ec-0a15-4e2c-b5d3-548a494be93e'::uuid),  -- objectid 191
  ('39543a63-6f8f-4899-90ac-975846d837e5'::uuid),  -- objectid 192
  ('52c39cf2-dc79-44b9-8073-b71ae17e18d5'::uuid),  -- objectid 193
  ('c1a117ef-6e9d-43b6-901f-5087f97d2214'::uuid),  -- objectid 195
  ('edaed337-2a67-4c42-96a6-03a70d2de5fa'::uuid),  -- objectid 196
  ('60d02d84-6344-4c53-bcf5-284fa3fca556'::uuid),  -- objectid 197
  ('2441e91f-db36-4966-8cff-30ada5158e44'::uuid),  -- objectid 198
  ('bf0dcaaa-dae3-4e2c-ac61-7130dc77c6fa'::uuid),  -- objectid 199
  ('cf9ef05e-055c-4a20-9a89-f9184c2d0de7'::uuid),  -- objectid 200
  ('1b4c0755-e866-4add-b72a-3e994c7cf202'::uuid),  -- objectid 201
  ('4312677b-c7d0-40ac-ba7a-37692a0b5cca'::uuid),  -- objectid 202
  ('ca06a183-b2b0-4b95-b11a-4f37a09588f4'::uuid),  -- objectid 203
  ('089cf436-8945-41ad-b5d4-9a4da803af3f'::uuid),  -- objectid 204
  ('1f21388a-d2c4-4d40-aef1-cd2248819e9c'::uuid),  -- objectid 205
  ('16c7297d-a9ad-411f-ac10-bb5420cf86cd'::uuid),  -- objectid 206
  ('c4450ee2-b676-4b87-8ef1-298d3dbea935'::uuid),  -- objectid 208
  ('d739a41d-9e1a-4871-b4de-3fe573362167'::uuid),  -- objectid 209
  ('83be7030-79ff-4c2e-89e7-ee096f1f17a8'::uuid),  -- objectid 210
  ('75b73978-6df4-4ad5-be78-d73629b424d9'::uuid),  -- objectid 211
  ('a6f0de33-d89e-4ec2-88e4-b818d98a03a1'::uuid),  -- objectid 212
  ('87a94f0a-f7d2-4d8a-b2c0-6a201fc4a2c1'::uuid),  -- objectid 213
  ('a8d2b7bb-9613-48d7-8521-cd29712ec50b'::uuid),  -- objectid 214
  ('a9b75b54-3fef-4b6b-bc5a-17ab6a8e2ed6'::uuid),  -- objectid 215
  ('527d26b1-1326-4433-a300-2988e59c7923'::uuid),  -- objectid 216
  ('fe3c1b29-f495-47b3-9e51-4dd8a4427648'::uuid),  -- objectid 223
  ('9d9533e6-9721-4b9e-9007-5bedaebc3543'::uuid),  -- objectid 225
  ('651f98f0-dfd1-4a87-94a9-2ecd86af9fca'::uuid),  -- objectid 227
  ('1979bdd5-daa0-4868-afa8-c7ec2c625609'::uuid),  -- objectid 228
  ('3aeb7ccd-cab4-4b2c-895a-b723098c26bd'::uuid),  -- objectid 229
  ('f11f86a8-82e7-4034-8653-5880272d15b0'::uuid),  -- objectid 230
  ('d7ba7c7f-bcee-4f9c-8fb0-d4d0133c086f'::uuid),  -- objectid 231
  ('e86d02bd-de40-4801-83ae-f8050c8336a9'::uuid),  -- objectid 232
  ('432b65eb-ae1d-4496-9e4d-4d12aabbdff2'::uuid),  -- objectid 233
  ('6f1e3ef7-a020-4ba8-8e38-5eb1f055c8be'::uuid),  -- objectid 234
  ('c94c1b46-cf27-4be5-bf12-bd68ec6e8113'::uuid),  -- objectid 235
  ('f7bdb109-99fd-485a-ae0b-681da6ab4861'::uuid),  -- objectid 236
  ('ac614813-48e8-44ba-9fe6-2b72b25d3359'::uuid),  -- objectid 237
  ('bc1325ae-d3d7-46b0-9fd2-c19235b2a167'::uuid),  -- objectid 238
  ('23b00130-0908-4403-9a1c-7d55eca4a428'::uuid),  -- objectid 239
  ('f8c061d3-cac4-4137-8f78-82a2c61a6e78'::uuid),  -- objectid 240
  ('09dc4f52-256b-4e4f-a09b-f38be18f729a'::uuid),  -- objectid 242
  ('ba999336-06c3-4330-9333-d00caf3eaa53'::uuid),  -- objectid 243
  ('3e4b4544-710e-4f24-8ad4-4e9c6dbdc184'::uuid),  -- objectid 244
  ('f325b4cb-ce70-4b04-86a8-0b5b248cc4ab'::uuid),  -- objectid 245
  ('0d22a4ba-3a63-4e13-8d19-4970bc35b6b1'::uuid),  -- objectid 249
  ('1151f956-0cd0-4a4f-bf70-bccd629ff6a5'::uuid),  -- objectid 252
  ('f7a712a3-de0e-4b00-baac-f2ad7aa2398a'::uuid),  -- objectid 254
  ('fbca692c-d3b8-45c9-8b99-730e1a3146b3'::uuid),  -- objectid 257
  ('10e5c30b-79cd-46c4-8579-14189309ed5e'::uuid),  -- objectid 266
  ('f61aa6fc-f7de-4f8d-b7df-c5ef630b2663'::uuid),  -- objectid 267
  ('8b896c73-6da2-4a06-b813-c731e8e1c310'::uuid),  -- objectid 268
  ('c042f30a-a114-4ec2-a678-834800e85fc2'::uuid),  -- objectid 269
  ('86a41fc6-d719-4db9-96c7-74f9b4d5d079'::uuid),  -- objectid 270
  ('7bc7b942-2229-441f-af8a-b6f818573146'::uuid),  -- objectid 271
  ('f43c237f-7f62-4187-b06a-d82dcf771620'::uuid),  -- objectid 272
  ('db89452a-dd64-42ae-857a-9fff34328365'::uuid),  -- objectid 273
  ('b4936afe-a86c-4c32-8229-1aa6e0112c90'::uuid),  -- objectid 274
  ('11fcdb0d-0add-4e52-875d-06d830b75adb'::uuid),  -- objectid 275
  ('33299e1a-e006-494f-a988-2d1758eee519'::uuid),  -- objectid 276
  ('f2dd4b2f-d84e-4709-a824-574385c6a46d'::uuid),  -- objectid 277
  ('581d97a2-1732-4d65-8252-d996acdf7b44'::uuid),  -- objectid 278
  ('a319f37b-4669-41b2-9631-18fe1a2b1d62'::uuid),  -- objectid 279
  ('c16ed8a8-6bba-4637-8560-c664ead3eb3e'::uuid),  -- objectid 280
  ('55dd63a8-301e-4c49-917c-40c06f0bc0bf'::uuid),  -- objectid 281
  ('61559e51-e02d-4d35-a940-be93a09f3dd6'::uuid),  -- objectid 282
  ('05eec28e-c02a-43bd-b15d-ece6928e1c0a'::uuid),  -- objectid 283
  ('b67ee179-1deb-42bd-85eb-888fe9b7d968'::uuid),  -- objectid 284
  ('9907c0e0-d02d-4d88-8dc3-2cd9013577e5'::uuid),  -- objectid 286
  ('4c8ad8c9-af1e-407a-a8ea-85f9dcb9cb7d'::uuid),  -- objectid 287
  ('aa422347-e71f-4302-b41c-a35604a2e612'::uuid),  -- objectid 288
  ('7e790ba7-d02d-49e3-99d9-cfb9447d4e61'::uuid),  -- objectid 289
  ('e649ce75-06a7-46e8-a045-a51eafce6393'::uuid),  -- objectid 290
  ('92f68fd9-69f3-435e-bc3d-90e58773f6da'::uuid),  -- objectid 291
  ('f76a3583-5b9f-4e4f-8bd2-2e5f13170d2a'::uuid),  -- objectid 292
  ('580c68b9-a357-490a-9111-f8dabe6c62c1'::uuid),  -- objectid 294
  ('c1111535-030d-4ecf-9671-fd774b645234'::uuid),  -- objectid 295
  ('61319d57-e71c-4c18-ab55-5251a2f7f48b'::uuid),  -- objectid 296
  ('791218a4-e629-4c9e-8ab8-28d7a61414e5'::uuid),  -- objectid 297
  ('d02130fc-3ed2-44f9-95ca-2b1ab7daee71'::uuid),  -- objectid 299
  ('980d35d1-38e0-4353-8f2d-79a953fd3259'::uuid),  -- objectid 300
  ('78a1de35-1217-4237-af32-d0d00af6aba2'::uuid),  -- objectid 301
  ('2cbac15e-ac2e-4b7c-8525-6f9b3941a13b'::uuid),  -- objectid 304
  ('1cd72520-3dd7-49c6-8b27-0705d782b289'::uuid),  -- objectid 305
  ('349136c1-d820-4a0b-8643-85def5b64a6d'::uuid),  -- objectid 306
  ('68f5f584-2f56-4971-a0fc-825324a99574'::uuid),  -- objectid 307
  ('29ea45c1-1bd7-4686-9771-81c8bea8bc71'::uuid),  -- objectid 308
  ('2d46e779-4beb-4abf-9b75-6dc69b4da708'::uuid),  -- objectid 311
  ('0883d563-a3fd-4420-9253-041164fd6f0f'::uuid),  -- objectid 312
  ('a79d892d-3b2e-419d-a133-643565424e68'::uuid),  -- objectid 313
  ('cc22c123-a1be-4e33-b7bb-5d9979a56ddb'::uuid),  -- objectid 316
  ('2ff96d0b-39cb-4df9-8312-50dc0b1c7b79'::uuid),  -- objectid 317
  ('5cdcd7bc-754c-46f2-a6ea-a29bb7ce6f5b'::uuid),  -- objectid 318
  ('fc7be384-7e9e-4f33-8cd9-1c1afaf72a0a'::uuid),  -- objectid 319
  ('7e74d6b7-d441-42e5-aa22-a1ef6a87771e'::uuid),  -- objectid 320
  ('c9746cef-e441-411a-93e4-6392b336a0cd'::uuid),  -- objectid 321
  ('baed16af-f6c8-4c53-b5a7-2b8c1e105431'::uuid),  -- objectid 322
  ('78294534-937c-40e6-9e94-7e30944890f4'::uuid),  -- objectid 323
  ('a221bb4e-3867-4a27-a594-2924c938118b'::uuid),  -- objectid 324
  ('f2fdb35c-3045-4c29-92d2-a1d1fe3988e7'::uuid),  -- objectid 325
  ('74ffe087-af06-4442-9525-963310e4cecf'::uuid),  -- objectid 326
  ('4609831e-3fc2-4f9d-8aee-921aa8e60f74'::uuid),  -- objectid 327
  ('df27a302-7a8a-4058-904d-c99da9b8173b'::uuid),  -- objectid 328
  ('83dbabc3-3775-4df0-a03b-f2c117ab055d'::uuid),  -- objectid 329
  ('3a19db3e-afba-43a0-97b2-65e4d57c1e31'::uuid),  -- objectid 330
  ('92831980-44cb-437e-ab58-50022287b30d'::uuid),  -- objectid 333
  ('53efef3f-a8f4-4818-9169-29afaa156881'::uuid),  -- objectid 335
  ('a7be5b2c-5677-4041-ada0-d1fd4937cc9b'::uuid),  -- objectid 336
  ('cf078353-d3a6-4342-8888-05d67eac052d'::uuid),  -- objectid 337
  ('645faac2-6841-4f30-96d0-e6c2f61d3522'::uuid),  -- objectid 338
  ('4030bc25-46b2-479f-9e0e-8deb55ad03d2'::uuid),  -- objectid 340
  ('3480c72c-35b4-4d21-871b-794774ef5ea0'::uuid),  -- objectid 341
  ('a2f018eb-eb1a-4d01-b043-eee92b65ae0a'::uuid),  -- objectid 342
  ('2fe719ec-626a-4df5-a07a-ca21766b81ab'::uuid),  -- objectid 343
  ('732c9d0b-195b-4fac-83d5-862f44ac5ecd'::uuid),  -- objectid 344
  ('f1c09d2f-a4fd-4223-85bd-1f85d848c7b2'::uuid),  -- objectid 345
  ('d6ee3fdb-b02d-4969-af6b-9bc6f5cf6b9d'::uuid),  -- objectid 346
  ('5d9e981c-6b17-4811-ac2d-30771fbb3fc3'::uuid),  -- objectid 347
  ('9afa9b4d-9108-4035-8536-0f2c11fafbe1'::uuid),  -- objectid 348
  ('331657f4-2c74-4658-81ff-e30ff14acda8'::uuid),  -- objectid 349
  ('745e7ccd-6fe4-40b6-b055-65876835e9e3'::uuid),  -- objectid 350
  ('e6e6d0f4-ae39-40bd-91ed-3a95563e7072'::uuid),  -- objectid 351
  ('ec1dacc3-85d6-44cb-9dce-9b92b621b9e7'::uuid),  -- objectid 352
  ('4a313552-d62d-4f13-9c11-e01bf62c5e06'::uuid),  -- objectid 353
  ('d84f051d-49a6-42ff-b4c2-15398edd3bde'::uuid),  -- objectid 356
  ('a29c4c10-6927-4280-bd48-86313f25c3a7'::uuid)  -- objectid 357
) AS s(gid)
WHERE v."visitGlobalId" = s.gid
  AND v."visitServiceId" = 'service_b9c42b1cd7994b3a80ff4a57806b96b9'
  AND v."visitFish" IS TRUE;

-- Question not answered: 216 submissions.
UPDATE vpvisit v SET "visitFish" = NULL
FROM (VALUES
  ('d497d6bc-5ae2-443e-9ea5-14e4c28bc07e'::uuid),  -- objectid 1
  ('5505c108-041f-485d-aae3-adbf37ab2a44'::uuid),  -- objectid 2
  ('ebd04b72-7b24-4453-b47b-98c7bc997ebf'::uuid),  -- objectid 3
  ('27173952-ddd7-4005-8c4e-9ef9307c4fbe'::uuid),  -- objectid 4
  ('b8cb300a-2628-4ea6-9f41-fe70597fd999'::uuid),  -- objectid 5
  ('2d4b3633-dbd4-4699-b959-c1a6a75a28f3'::uuid),  -- objectid 6
  ('44c4d62d-3661-40c0-bb51-3306206ec456'::uuid),  -- objectid 7
  ('509d6f4f-41f4-43dd-a3f7-33bce4e1ead1'::uuid),  -- objectid 8
  ('fca54b55-6ed2-4430-9cc4-7f740803ecb1'::uuid),  -- objectid 9
  ('34f383c7-d03a-42d5-b2af-149a2bf78a2f'::uuid),  -- objectid 10
  ('a7b40ef0-2af9-4cc1-82ff-9d4ebc2dd1f7'::uuid),  -- objectid 11
  ('c07fbd25-fc3e-482c-89b1-8936b21a49f0'::uuid),  -- objectid 12
  ('b5c3d1db-2364-4503-aa97-6f93f888506c'::uuid),  -- objectid 13
  ('7db0ac18-b692-42b7-91ce-7bcb15ca0e23'::uuid),  -- objectid 14
  ('ac357ec8-fafe-4f3a-b498-ee05cbaaf29b'::uuid),  -- objectid 15
  ('7cddb351-36d2-4296-958f-166012ec87b9'::uuid),  -- objectid 16
  ('feb8fbf7-a2e9-48c9-b6f7-1ab558da9260'::uuid),  -- objectid 17
  ('99c33392-0326-4b4c-b4d2-89c76700b171'::uuid),  -- objectid 18
  ('1b8dfa35-0322-44d9-909f-c45cac22b277'::uuid),  -- objectid 19
  ('6e8c8e41-22f5-4512-b8cf-cf4237a7af4f'::uuid),  -- objectid 20
  ('ae3301fd-87c9-4d9c-9fee-8c3ca80206af'::uuid),  -- objectid 21
  ('a8856d4c-a998-4263-967b-7cc9c0aaac39'::uuid),  -- objectid 22
  ('77d7b313-01e8-4487-a5a4-5b59687908f7'::uuid),  -- objectid 23
  ('abef6dc6-eea8-4368-8621-036901f83c00'::uuid),  -- objectid 24
  ('973b9f49-7ed2-47b1-8d24-058e86e61698'::uuid),  -- objectid 25
  ('a2711820-0871-406b-8113-f7ad18f74139'::uuid),  -- objectid 26
  ('8216b2db-7205-4b42-a8af-757bb045679e'::uuid),  -- objectid 27
  ('072726a9-7604-4564-9607-a08e4cb67cbe'::uuid),  -- objectid 28
  ('a6e2c085-1675-46b2-bec0-90100f80e999'::uuid),  -- objectid 29
  ('0a194f9e-75ce-4d51-8ef6-3694933253f7'::uuid),  -- objectid 30
  ('cdbb8077-dca2-42df-a439-b5cfa6914e6d'::uuid),  -- objectid 31
  ('2c45d76f-bf60-4b0a-9696-0c761605d2db'::uuid),  -- objectid 32
  ('ad9a05d8-983b-4995-8bd4-c2e26d892863'::uuid),  -- objectid 33
  ('99867303-48a6-4fd2-a71d-8d048323b8d3'::uuid),  -- objectid 34
  ('e9bec90c-2e4c-4512-a918-92f061498e18'::uuid),  -- objectid 35
  ('37df96a0-aa5e-418c-b004-fc25614bde0c'::uuid),  -- objectid 36
  ('c2ad0e08-4ea4-4f01-831d-dc436170c8ae'::uuid),  -- objectid 37
  ('fc566d7f-36b8-4943-8664-39aceead0e64'::uuid),  -- objectid 38
  ('7565ef9f-2704-4cb9-a2d6-be996fd944a8'::uuid),  -- objectid 39
  ('1d2b8652-be15-4531-8cbf-96de005c293e'::uuid),  -- objectid 40
  ('fc65fb1a-3711-459d-a6d6-2232aebd18e5'::uuid),  -- objectid 41
  ('0a99257b-932a-4c33-9dab-aab2abee7695'::uuid),  -- objectid 42
  ('892bafef-fa59-4f58-8655-293884ad7bc8'::uuid),  -- objectid 43
  ('bbde891a-c001-487c-9918-ded614060056'::uuid),  -- objectid 44
  ('91d7dece-f9dc-40ff-95fe-13ff0bf15cda'::uuid),  -- objectid 45
  ('0eb4e632-60de-447b-8fea-f80abe473726'::uuid),  -- objectid 46
  ('caca1fd8-af1f-4ec4-acbc-ee1b77fa7339'::uuid),  -- objectid 47
  ('3c550d8b-a264-43b0-a11b-40ed92ac2eb1'::uuid),  -- objectid 48
  ('5c69b0e5-b393-49e1-93a2-91ce91787043'::uuid),  -- objectid 49
  ('811a664d-3c5d-47ab-8703-1ea41f680624'::uuid),  -- objectid 50
  ('75275708-7292-45e1-ada5-2d356bd6deea'::uuid),  -- objectid 51
  ('caef71e3-a665-46d0-beeb-002f21685041'::uuid),  -- objectid 52
  ('7386abf4-30d7-4ec9-9236-40dad66a7997'::uuid),  -- objectid 53
  ('ed466282-8aac-4dc0-be69-2af165d8a5ed'::uuid),  -- objectid 54
  ('7756fd82-7f40-4f45-975d-0c62ffe7031a'::uuid),  -- objectid 55
  ('708d76bf-80b9-44c6-9fd3-a49c02883450'::uuid),  -- objectid 56
  ('9de0635e-9a9a-4cce-b9f3-bc13ec87520b'::uuid),  -- objectid 57
  ('0fa7a9cf-9f68-4505-9b2d-ca5e0cddfae6'::uuid),  -- objectid 58
  ('678ee628-6609-4c81-91e0-8956b4829517'::uuid),  -- objectid 59
  ('85ca1986-70b7-44cd-982d-b133164e79fc'::uuid),  -- objectid 60
  ('79a76955-9d26-4c50-b495-dc5f588b924d'::uuid),  -- objectid 61
  ('11893c1f-3560-4b0b-8ea7-0e8b6b128b8e'::uuid),  -- objectid 62
  ('668d4a5e-3133-4b38-b795-54d6f334233e'::uuid),  -- objectid 63
  ('cbc39073-3803-4ae9-8ba7-12d56ef92159'::uuid),  -- objectid 64
  ('69a1fabf-91f5-44c0-a416-8107e4af0da0'::uuid),  -- objectid 65
  ('3051ff43-a08f-45b6-a456-038785f1b0eb'::uuid),  -- objectid 66
  ('55c8450a-cac2-4886-b2c5-d1d0f7292d23'::uuid),  -- objectid 67
  ('3d3c2e9d-e962-4783-8856-3b2b6abfa405'::uuid),  -- objectid 68
  ('1184f914-1cf8-4c1b-9dfa-008b6b0572d4'::uuid),  -- objectid 70
  ('06cffd32-7691-4f1f-b3c2-7312eda51429'::uuid),  -- objectid 71
  ('99063390-e6e3-457a-8878-c38ee47c0079'::uuid),  -- objectid 72
  ('d5420da5-f388-42d4-9a9f-a89b6ddab302'::uuid),  -- objectid 73
  ('0b80b483-1b2d-4428-8e53-88515dceb53c'::uuid),  -- objectid 74
  ('7076c72d-1527-491b-aa2a-111c4c4dbaa4'::uuid),  -- objectid 75
  ('d3e385a2-883f-4e04-ac55-414e201c5e77'::uuid),  -- objectid 76
  ('11dd6936-1485-425f-943d-41cba2f7c53a'::uuid),  -- objectid 77
  ('1d0e5ad5-bbb4-4857-b920-d1051834fc81'::uuid),  -- objectid 78
  ('c2c8c8a2-589d-443c-83e6-17caff8ef542'::uuid),  -- objectid 79
  ('5375d55b-2272-4b81-9ce0-79778a2a33d5'::uuid),  -- objectid 80
  ('d636955f-2ead-4a68-9d2c-48f04458a38e'::uuid),  -- objectid 81
  ('a5516436-3dbe-42c1-b676-afdecab8588f'::uuid),  -- objectid 82
  ('55071dc3-2aef-4fc6-8a6d-5c4ccb5fa84d'::uuid),  -- objectid 83
  ('5ee581f2-ad74-4f7d-8fdf-d98d14dc86af'::uuid),  -- objectid 84
  ('54e44347-4f72-44ea-965c-6ef7fff2926c'::uuid),  -- objectid 85
  ('81ef95bc-4ec2-44a3-9d2b-9306e7eb5efc'::uuid),  -- objectid 86
  ('ced7b286-2bf0-4b10-b4f4-c813382b381f'::uuid),  -- objectid 87
  ('56221f45-8760-473a-b23d-56bb00f55611'::uuid),  -- objectid 88
  ('345f1847-dddd-4344-ae07-c6faa762d2fe'::uuid),  -- objectid 89
  ('fb370a92-4696-45e3-aba4-9e98266c4c0d'::uuid),  -- objectid 90
  ('11af5d27-1083-48c0-9408-2d3406da0739'::uuid),  -- objectid 91
  ('5383c7f0-dbd2-4999-8ab9-91edb8439f5f'::uuid),  -- objectid 92
  ('0ee0a576-7d19-43dd-b70d-776f91df549f'::uuid),  -- objectid 93
  ('01db9b55-e3c7-4a4b-9c57-9f4eed7b921b'::uuid),  -- objectid 94
  ('afba9cc6-d863-4a42-8b6f-e339b7bb79ed'::uuid),  -- objectid 95
  ('4f930404-20a2-4e18-a468-4477081e5093'::uuid),  -- objectid 96
  ('9aeb425c-7d23-4ad5-b28a-ad9302af3868'::uuid),  -- objectid 97
  ('c50e2ce8-2191-4c02-96b2-70f2476236eb'::uuid),  -- objectid 98
  ('09a34e18-0d8b-43f0-bd24-28e6e52138fe'::uuid),  -- objectid 99
  ('68d50b13-ac52-4d9b-90fa-1bd9d4c923db'::uuid),  -- objectid 100
  ('817e12b1-275c-47ce-a7bb-d611e1e4fcf4'::uuid),  -- objectid 101
  ('c96118a5-4742-4d65-a996-6f9803c211a6'::uuid),  -- objectid 102
  ('fcaacabf-838f-4104-b97a-1951ae806d2f'::uuid),  -- objectid 103
  ('e27166df-37d0-4686-9ca6-e03b1efbaf58'::uuid),  -- objectid 104
  ('b7eee652-6f4e-4561-84c1-22674a1ff1fa'::uuid),  -- objectid 105
  ('28df1eb9-76ea-4735-a868-87825285540e'::uuid),  -- objectid 106
  ('6d49ef4e-7502-4425-94bb-657f76e27ae9'::uuid),  -- objectid 107
  ('04ea79e7-f6db-4037-9e81-6d62e101c03e'::uuid),  -- objectid 108
  ('9d9b6eb7-2c04-42c1-993b-53c6fef53dd3'::uuid),  -- objectid 109
  ('0e784091-cebe-4b5a-a777-373f859bb307'::uuid),  -- objectid 110
  ('ffbd15e1-a6d1-42e5-943e-a9f0c08e99a4'::uuid),  -- objectid 111
  ('ed6e0de0-c1b4-429d-8ea1-0785caf68842'::uuid),  -- objectid 112
  ('472c7195-d86c-4ec2-9443-f21d0dce799e'::uuid),  -- objectid 113
  ('6ce05178-3199-4646-b532-c14bf4417c08'::uuid),  -- objectid 114
  ('85e43dc1-b4e2-41c6-bdea-1816048a256b'::uuid),  -- objectid 115
  ('ddbdb67e-a7bd-428f-bbe8-41ccccfd236c'::uuid),  -- objectid 116
  ('2961a647-2e43-4223-8a8e-352cabb8edad'::uuid),  -- objectid 117
  ('cfaa4139-05f4-4e71-96db-968d2ed7f539'::uuid),  -- objectid 118
  ('b43fd44a-b062-4160-bb69-5b7e9be7bd66'::uuid),  -- objectid 119
  ('5688e543-e69d-4717-81ee-585c6d927bd4'::uuid),  -- objectid 120
  ('ccf3b224-6c82-44fe-9cd8-db0b6c0b0a66'::uuid),  -- objectid 121
  ('254ba33e-ac5f-40b7-8182-e8ca2d627132'::uuid),  -- objectid 122
  ('2ed6b07b-168a-48cf-bcdc-aab1d74cb8c1'::uuid),  -- objectid 123
  ('04d4c944-67ee-4b37-8b0e-3966ec085f7c'::uuid),  -- objectid 124
  ('7f525949-68bb-40b8-b0c5-4a59d65229f7'::uuid),  -- objectid 125
  ('5c05ddc3-89ca-4637-b947-b6567c39656a'::uuid),  -- objectid 126
  ('6b15d480-bf2d-45fd-956e-4d3253a2509f'::uuid),  -- objectid 127
  ('4fce3c8c-0d8c-4c18-83cc-f9f8b30f077f'::uuid),  -- objectid 132
  ('3d0954bd-0602-497c-aee8-9fbff71c59a3'::uuid),  -- objectid 138
  ('e6c97407-9692-435f-a490-6ea23d841d00'::uuid),  -- objectid 139
  ('0f7139de-3ba5-422c-86cc-0a7ad8ca8705'::uuid),  -- objectid 140
  ('61449de6-ad30-44c1-bc55-15d645d846d7'::uuid),  -- objectid 141
  ('955935d7-2c76-4153-af37-82aa91949064'::uuid),  -- objectid 142
  ('7e69eff7-0950-4f36-9cac-3e3cbf24175c'::uuid),  -- objectid 143
  ('0c88e23b-8710-4275-91a2-2757b214e569'::uuid),  -- objectid 144
  ('0f065fa7-887e-48a5-8d09-3bc826be1264'::uuid),  -- objectid 145
  ('5b31a490-c150-4b79-86a6-9657eb2d33f5'::uuid),  -- objectid 146
  ('54070143-1ecc-4b7a-bad0-3afa963074af'::uuid),  -- objectid 147
  ('547240b5-c082-4580-af07-0fd2e63dc7e4'::uuid),  -- objectid 148
  ('e4b03675-8d5f-495b-98a1-85ac53e938ca'::uuid),  -- objectid 149
  ('acea6983-8573-45fe-aaa2-a4f254113a9d'::uuid),  -- objectid 150
  ('36cbc774-887e-4e90-ada1-492bd7e29d56'::uuid),  -- objectid 151
  ('6c554b33-2c6f-40c4-acf6-d02959c76d90'::uuid),  -- objectid 152
  ('f9cf6db1-47a9-4789-b078-6a0c1849f529'::uuid),  -- objectid 153
  ('83f0469a-2e1c-4814-8644-274d76500726'::uuid),  -- objectid 154
  ('5d19975c-9b24-417e-9944-8ce5262e483d'::uuid),  -- objectid 155
  ('2a489575-df28-4cd0-be37-bdf47d736a95'::uuid),  -- objectid 156
  ('c46976f6-ecf3-4f90-ab85-85f71db5dc37'::uuid),  -- objectid 157
  ('9de50989-4089-44d0-b92a-a283c4597779'::uuid),  -- objectid 158
  ('e813d5d6-1eb2-46bb-b6e3-3f6f13d1abed'::uuid),  -- objectid 159
  ('6e6a92b8-603f-43e0-9331-9fa70d5af9ed'::uuid),  -- objectid 160
  ('3884d678-a80b-4d6c-beda-7faf9dc57a84'::uuid),  -- objectid 161
  ('f56fc16d-afd9-4a42-96ca-6d87dc39345e'::uuid),  -- objectid 162
  ('d55b9feb-22f6-48c2-ad50-4064ef3e5c37'::uuid),  -- objectid 163
  ('381d9dfa-db60-4901-b55a-9e8637f7dc5c'::uuid),  -- objectid 164
  ('4162685d-310e-4cbd-8a0a-f878633e0724'::uuid),  -- objectid 165
  ('637e0752-a382-4c6e-9fc8-14d879dfc76b'::uuid),  -- objectid 166
  ('9f861f19-a355-418e-8c98-d5ff7aa43c12'::uuid),  -- objectid 167
  ('39b5044b-f2b3-47ff-9b51-b0fa99b44a51'::uuid),  -- objectid 168
  ('288a7967-6681-40f6-b8c0-289c5517a491'::uuid),  -- objectid 169
  ('8acfa20c-2661-48a2-8a22-c8325bb7dce5'::uuid),  -- objectid 170
  ('4978c099-83ec-4ba4-999b-ee4595a63f0a'::uuid),  -- objectid 171
  ('a9a6a6b6-712a-4a69-b85c-3ae4d94d4ae5'::uuid),  -- objectid 172
  ('2fa9eba6-17bf-416f-90c7-7be71097ba8c'::uuid),  -- objectid 173
  ('fa6c7492-b025-485c-83d0-508170c9b8b5'::uuid),  -- objectid 174
  ('5d1504cd-f6f6-4016-bdc2-a5562c7aeb73'::uuid),  -- objectid 175
  ('351e50af-30ef-48a4-b828-fc3a951acf40'::uuid),  -- objectid 176
  ('0f04d58a-ab5f-466d-9dec-f52c53a96b28'::uuid),  -- objectid 177
  ('a80531c3-9d03-459f-9368-bfff5cc66757'::uuid),  -- objectid 178
  ('7f6e7238-a973-4988-a07a-187dc9a1d700'::uuid),  -- objectid 179
  ('fcd4a19c-e1c4-40cf-a97c-4b8fdd8c08d9'::uuid),  -- objectid 180
  ('8ea0fe53-f35d-4e04-b66d-24f320410b1a'::uuid),  -- objectid 181
  ('e788356f-5994-4ec0-9e67-6a76f2515b49'::uuid),  -- objectid 182
  ('343df1cb-f404-458c-b0a0-d40681acbf6a'::uuid),  -- objectid 183
  ('1c756822-9cdc-40e5-89d5-b792b7b06676'::uuid),  -- objectid 184
  ('3de01648-25db-452f-a8c8-8a4d28ee89b6'::uuid),  -- objectid 185
  ('a7bbac21-5f05-4ce7-9a76-aab16fb70606'::uuid),  -- objectid 186
  ('a006b392-e3c3-4d96-9105-00e5db6f2e7c'::uuid),  -- objectid 187
  ('cb23303b-6a2c-41d5-a768-1698441679d4'::uuid),  -- objectid 188
  ('589b8f7d-b915-4f0c-890c-36d964fd9fce'::uuid),  -- objectid 189
  ('c7c8d3b5-ed2d-41c3-9dae-1393fec4c55d'::uuid),  -- objectid 194
  ('3be53271-a8d5-4a2e-9fcc-52669d9b0549'::uuid),  -- objectid 207
  ('98220c28-a90a-4fec-9d6a-0cd63257d6fd'::uuid),  -- objectid 217
  ('e4575d9d-c588-443e-9c1f-bd366f26da39'::uuid),  -- objectid 218
  ('b73b2d33-b745-417d-a866-6f97e934db4f'::uuid),  -- objectid 219
  ('f5314839-daaa-4da1-b5dc-cf9e1447c107'::uuid),  -- objectid 220
  ('4995bcf6-b966-43f9-9569-5098cf6f025c'::uuid),  -- objectid 221
  ('be81bded-4563-4f20-bcc1-2eb5eae96b11'::uuid),  -- objectid 222
  ('1eb036f8-3738-4efc-9d37-9cac9cb037bc'::uuid),  -- objectid 226
  ('e4423fbc-78fb-4402-9cad-02362a06073c'::uuid),  -- objectid 246
  ('1550c067-0359-416c-aecd-e09a05c7fb16'::uuid),  -- objectid 247
  ('d24eace0-ad9f-4cac-9fa7-08147f904e1e'::uuid),  -- objectid 248
  ('96f77592-96f6-4875-99aa-2453e41f140e'::uuid),  -- objectid 250
  ('ca1a87af-7d24-42c5-addd-afb500c7c2da'::uuid),  -- objectid 253
  ('f323942f-d7f8-40bc-a99e-3944f2c86da9'::uuid),  -- objectid 255
  ('4eb3deca-5a91-4b50-84d1-474f34a30926'::uuid),  -- objectid 256
  ('2e292209-816f-45c8-a1ad-cef75def393d'::uuid),  -- objectid 258
  ('72369903-2eaa-4a61-9f93-6ab2098d78b1'::uuid),  -- objectid 259
  ('2c6360cb-c8ed-4708-b134-3d19f869ec44'::uuid),  -- objectid 260
  ('c623fe7f-9488-43b8-8261-68d3a490ac38'::uuid),  -- objectid 261
  ('69bc1097-738f-4948-b11b-ca395d558305'::uuid),  -- objectid 263
  ('b4ac6053-64f4-41d6-927b-be5162b4fbf4'::uuid),  -- objectid 264
  ('3a3e2a7b-4f82-4a5a-9868-dda9f19490c9'::uuid),  -- objectid 265
  ('adfeadb1-4b7e-44f4-9c53-90cb985e4c62'::uuid),  -- objectid 285
  ('a182724f-f8e0-485b-980d-33cac8910ff9'::uuid),  -- objectid 293
  ('5291edd9-4a6e-495f-91a4-205947c857a9'::uuid),  -- objectid 298
  ('e74f73f8-ac26-42bb-b88c-703545a39173'::uuid),  -- objectid 302
  ('c7d9b1a0-7802-439e-826e-89b6b9515506'::uuid),  -- objectid 303
  ('318fb3da-97f1-49d7-9373-3ac564089301'::uuid),  -- objectid 310
  ('7b43d41f-2ef7-431b-8f56-469d9336520e'::uuid),  -- objectid 314
  ('dad9e009-62ba-40b4-a59f-8804f74329ea'::uuid),  -- objectid 315
  ('99a88b98-251a-4f10-8ba7-d6de9ff8361d'::uuid),  -- objectid 331
  ('ed90be71-0848-42e1-8fa6-e876601f0e45'::uuid),  -- objectid 332
  ('66f5df5b-5547-4724-8b32-f2654947dea7'::uuid),  -- objectid 334
  ('bb816baf-9818-4c5f-b4f2-2964cef75adf'::uuid),  -- objectid 339
  ('a3bf6d7f-2316-42b4-b4c5-f00db36d1425'::uuid),  -- objectid 354
  ('8e703754-cd68-4e60-b653-a74d4dbd979b'::uuid)  -- objectid 355
) AS s(gid)
WHERE v."visitGlobalId" = s.gid
  AND v."visitServiceId" = 'service_b9c42b1cd7994b3a80ff4a57806b96b9'
  AND v."visitFish" IS FALSE;
