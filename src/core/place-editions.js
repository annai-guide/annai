/**
 * Which Wikipedia editions are a place's own: those of the languages official there, English left out, as annai always reads it. A grid of languages,
 * never of countries: near a border it holds both sides', and where a place is claimed by more than one side every side's or none.
 *
 * Written by scripts/place-editions.mjs from Natural Earth's provinces and disputed areas (public domain) and the judgements in
 * scripts/place-editions.tsv: change those and run it again, never this file.
 */
/** The sets of editions a cell can have. */
const SETS = 'ru fr es pt id ar ar,fr zh ru,sah ja no es,pt es,qu kk,ru tl fr,sw hi my ru,zh it sw fa fr,mg fr,pt sv vi ar,so ay,es,qu ug,zh ay,es,pt,qu kv,ru mn my,th tn am ar,fr,zgh de fj,hif fr,ln no,sv th af,tn mn,zh ur bo,zh dv fi,ru kk,ru,uz ko am,ar es,gn es,pt,qu fa,ps fi fi,sv hi,ur id,ms ms ru,uk tk am,ar,so am,so ar,fa el el,tr fa,ps,ur fr,ha fr,ln,sw fr,nl ha kk,ru,ug,zh lo,vi mn,ug,zh my,zh nl pt,sn sn tr uk uz zu ca,es es,gn,pt ml mn,ru mn,ru,tyv sd,ur te tk,uz af ar,he ar,so,sw ba,ru be,ru bo,hi,zh bo,ne,zh fr,pt,sw ga hi,or kn kn,te ko,zh lo,th mr nn,no pl ro ro,uk ru,tyv si,ta sn,tn ta av,lez,ru ay,es,gn,qu az bn bs,hr,sr da da,sv de,fr fa,tk fa,ur fi,no,se fr,it fr,yo gd hi,ne ig is ja,ru km,th km,vi ms,tl no,se ro,ru,uk yo am,sw ar,ckb ar,ckb,fa ar,tr az,fa ba,ru,tt bg,ro bn,hi bn,my crh,ru,uk cs,de cy de,nl de,pl es,eu es,fr es,gl et fa,ps,tg fa,ps,tk fr,ht gu hi,ks,ur hi,mr hi,pa hi,sd,ur hu,ro,sr id,pt,tet kk,ru,tk km kn,mr lo ml,ta mni,my nso nso,tn or or,te sq,sr vi,zh ab,ka,ru am,ar,fr am,ar,fr,so am,ar,so,sw am,so,sw ar,ckb,fa,tr ar,fr,ha as,hi,zh av,ce,lez,ru ay,es,gn,pt,qu az,fa,hy ba,ru,tt,udm be,lt,ru be,lv,ru be,ru,uk bg bg,ro,sr bg,tr bn,or bo,dz,zh bo,hi,ug,zh bo,hi,ur,zh bo,ug,zh bs,hr,hu,sr cs,de,pl cv,myv,ru da,de de,fr,it de,fy,nl de,it de,it,rm el,mk,sq es,eu,fr es,fr,ht es,gl,pt et,lv et,ru fi,no,sv fo fr,rw,sw fy,nl gu,hi gu,hi,mr gu,hi,ur gu,mr gu,sd,ur ha,yo hi,or,te hi,pa,ur hi,ug,ur,zh hr hu hu,ro hu,sk hu,sr ka,krc,os,ru kk,ky,ru km,lo kn,ml,ta kn,ta kn,ta,te ky,ru,tg ky,ru,tg,uz ky,ru,ug,zh ky,ru,uz lt,lv lv mhr,ru mk,sq,sr mr,te ms,th myv,ru ne nl,pt nso,pt pa,ur pl,uk pt,sw pt,tet pt,tn ru,tt ru,tt,udm ru,udm ta,te tg tg,ug,zh tg,uz ab,ka,krc,ru ar,ckb,tr ar,es,fr,zgh ar,fr,it ar,fr,kab ar,fr,so as as,bn as,bn,dz as,bn,mni as,bo,dz,hi,zh as,dz as,dz,hi,zh as,hi,my as,hi,my,zh as,mni as,mni,my av,az,ka,lez,ru av,az,lez,ru av,ce,ka,lez,ru az,fa,hy,tr az,hy az,hy,ka az,hy,ka,os,ru ba,kk,ru ba,ru,udm be,lt,lv,ru be,lt,pl,ru be,pl,ru be,pl,ru,uk bg,el bg,el,mk,sq bg,el,tr bg,mk,sq,sr bn,bo,dz,ne,zh bn,bo,ne,zh bn,dz,hi,ne bn,hi,ne bn,hi,or bo,dz,hi,zh bo,hi,my,zh bo,hi,ne,zh bo,hi,ug,ur,zh bo,my,zh bs,hr,sl,sr ca,es,fr ce,krc,os,ru cs cs,de,hu,sk cs,de,sk cs,pl cs,pl,sk cv,mhr,ru cv,mhr,ru,tt cv,ru,tt da,pl de,fr,it,rm de,fr,lb de,fr,lb,nl de,fr,nl de,hr,hu,sl de,hr,sl de,hu de,hu,sk de,it,sl de,sl el,sq es,nl,pap et,fi,sv et,lv,ru fa,hi,ps,tg,ug,ur,zh fa,hi,ps,tg,ur fa,hi,ps,ug,ur,zh fa,hi,ps,ur fa,ps,tg,ur fa,ps,tg,uz fa,ps,tk,uz fa,tr fi,no,ru,se fi,no,se,sv fi,ru,sv fr,ig fr,ln,pt fr,nl,pt gom,kn gom,kn,mr gom,mr gu,hi,sd,ur hi,ks,pa,ur hi,mr,te hi,my,zh hi,te hi,ug,zh hi,zh hr,hu hr,hu,sr hr,it hr,it,sl hu,pl,ro,sk,uk hu,ro,uk hy,ka,tr hy,tr id,ms,ta,zh id,ms,tl it,mt ja,ko ja,zh ka ka,os,ru ka,tr kk,ky,ru,tg,uz kk,ky,ru,ug,zh kk,ky,ru,uz kk,mn,ru,ug,zh kk,ru,tg,uz kk,ru,tk,uz km,lo,th km,lo,vi kn,ml kn,mr,te ko,ru,zh krc,ru ky,ru ky,ru,tg,ug,zh ky,ru,ug,uz,zh lo,my,th lo,my,zh lo,th,vi lo,vi,zh lo,zh lt lt,pl lt,pl,ru lt,ru mhr,ru,tt mn,ru,zh mt nl,pap no,ru,se nso,pt,sn nso,sn nso,sn,tn nso,tn,zu nso,zu pa pl,ru pl,sk pl,sk,uk pt,zh,zh-yue pt,zu rw,sw sq tl,zh tn,zu zh,zh-yue'.split(' ');
/**
 * A line for each degree of latitude, from the north pole; in it, from 180° west, runs of cells one degree wide: a set by its letters (a to z, then
 * Aa to Zz) or "-" for none, then how many cells when more than one. What follows a line's last run has none.
 */
const ROWS = `







-230a-3a12-23a3-a4
-196k12-3k3-2a-7a22-12a3-9a10
-190k18-2k-19a2-6a2-16a2-12a15
-190k14-2k5-62a-a13
-193k6-k5-42a-20a2-a2-2a2-2a9-48i
-195k3-6k2-34a10-18a-3a22-23i6-5i2-2i
-235a12-14a3-2a28-21i16
-198k2-34a7-18a-2a29i3-i2-18i9-3i4
-233a6-10a3-2a3-a32i11-i8-5i2-2i5
-231a6-11a5-a36i20-9i11
a3-a-166k2-30Ed6-22a6-9a45i42-i5-19a2
a2-168k2-26k3Ed6DsEd4-21a8-5a43i54-5a-a2-6a2
-195k5HfDs2Ed2Ds3Md2Ola6-11a3-3a-3a48i57a17
a4-188k5An3HfBcMe2Ds2Bb2Au2a11-2a4-a15Ae3a40i57a17
a8-184k4An2y5BcBb5Au2a11-a8Ae3a5AeaAe6a38i54a21
a11-145Dy10-26k2An3y6Bc2Bb4Aua19Ae17a39i54a21
a12-143Dy12-24k3Any9BcBb4Au2a7-a9Ae15a42i50ai2a22
-4a4-147Dy12-22k3An3y7-Bb6Au2a14Ae16a44i48a27
-157Dy7-23Da3kAn2y8Bc3Bb5Au3a13Ae15a48i41a31
-101b7-64Hg2-10Da6k2Any6-2Bc2Bb7Au2a15Ae13a49i37a34
-101b10-62Hg-10Da5k3Any5-3Bc3Bb4Au3a17Ae12a49i32ai3a30
-101b10-3b2-68Da5k3Any8Bc5MfAu2a19Ae8a53i30a18-2a14
-101b11-2b2-69Da3k3An2y8-Lt3Ex2He2a19Ae4a57i6a2i22a17-3a8-3a
-101b16-55Dv2-11k6Any8-Ex3Hd2ExHea23Iy4a54i2aia5i15a10-7a3-4a8
-102b15-49Dv-4Dv3-12k2Dn3Doy8-Hd6Lua19Ij3aIy4a64i14a8-15a8
-103b14-55Dv-15Dn4Doy4-y-IiIh5IiGh2Cpa15IjLd2Oh3Ix2GfKcCo5a59i13a7-16a9
-101b16-54Ct3-14GuDn3DoyDoDn-4Og3Od2IhKdGhCp4a13Gt2Le2Iw2Ix2GfElCo5a8n3a53i7a8-16a8-2a2
-100b17-52Ct4-14AkGu5AkEtLgDb3Os3OfOeGg3Cp5a10In4GtLf2Iw4ElCo6an13an2a64-a2-11a8-3a3
-100b14-55Ct4-2Er3-6Hi2GwEsAk6EtDb8KeGgCp8a9In4a7ElCo6n19a15De6a20s6a18-11a6
-101b16-5b-46Ct3-2Er4-6BwHiGwEsAk6EtDb8KfCp6Gi2Bg3a20Co4an20a10Dea2De5Ch2a20sh4s2a17-12a3
-100b23-46Ct2-3Er4-3bBqBw2Es2Ak7Gs2Db7KgGi7Ca3Bg2a13n6aKb3n23ana4De9Ch2Cg4a16s2h5sa17-12a3
-100b22-59bBq2LkLj2Ak5Eq2GsLb4Db4Is2Ca10Bg4a8n39a3Ch7DeCh2Af3Cg6a5Cg4a2sh7sa13-a3-10a2
-100b19-59b7Li2DpAk4Eq4KyLc2Ot3OuIsCa13Bg4a5n40BsNmCgChAf5Ch3Af9Cg7AfCgOis3h7s3a11-a3-9a2
-100b16-58b13Dp2Ak4Eq3LaKzHv4MxDdCa2Dd2EeCa5Bg7a5n39Bs2Bu3Af25Aq4h11sas3a8-a-8a2
-100b16-b2-4b-51b11Dp2AkGyAkGx2Ak3LnLoHvHt2HuMyDd4DcEe2Ca2Bg8a7n35Bs4Ac3Bu2Af24Aq5h10s3hsa5-a3-8a2
-100b11-b5-6b-53b9DpGvLhGy2Gx2LpLqLmLlMtHtHwFgHuDc6Ee2DdBg2Ep2Bg3a10n34Bs4Ac4Bu2Af24Aq4h13s2a4-2a3-5a4
-102b8-2b4-62b8Gv2t5Mw2KvDmGr2MuFg2Dc6EeDdCa-Ep5a8Dia3-n6Av4n20Bs3Ac7Bu4Af17Aq2AfAq3h14s3a4-2j2Dz-4Dz2a2
-105b-6b2-64b8Dt2t5Mv2Dm3Gr2HwFgGkEmDc2Em2Dc2-3Ep3-a3Nu3a2Gc2Di-n6AvCb3Av3n17Bs2Ac11Bu4Af15Aq4h15s2a5-4j4Dz3
-170Ew4c2Eu2Hab8DttDtt4-HsDm4Fs2GkEm6-10FuJd3HxKxGc2Di-2n5AvCb5Av5n7Hy2n5BsAc14Bu2Af13Aq2h17Cxhsa4-4j5Dz2
-170EwHcEw2c2Eu2Ha2Kw4-2b-b2t6HsDm2FsIk2KkGj3Gl2Gj-4Bz3-4Fu2NgHxNhJw2Di2-2nFi3AvCbCk4Cb4Av2n3Nl2Hy7Nk2Ac15BuAq7AfAq6h17Cx2Ntsa3-4j7
-171Hc3c4EucCd4-4Dt2-t7-FsIkGzKi2Kh2KjGl2Bz12Ni2MzKaJzJuJv2Dk-2FiBhFiNoCk2BhCk3Cb4Av4NjIg2Nv3If4Ac17h6Aq3h20Cx3Aw2-8j3-j
-171dl2c4Cd3-2Cd2-3t2-3t6OyGz2Bl3Bm2Bz16Na2Jy3Dk3-Bh9Ck2Cb4AvNnIe2Ig2NxIf4Ac16h30Cx3Aw3-9j3
-148d-2d2-17d2l2c4Cd7-3t2-5t4Lr2Bl4Bm2Bz17JxGe3EkDk-2Bh10Ck3Cb2Jc2Id2IeIdNwAc19h27-h3CxAw3-11j4
-151d2-17d2l2c4Cd4-6t2-2t6-2Bl6BmBz17McEkGeEk2Dk-3Bh2Dq3Bh6Ck3Jc2JaEy2JaJb2Ac18h26-h2-2Aw5-9j4
-154d-16dlc6Cd-6g6t5-3Bl7BmBz12Ej2Je2Fzv6-2Dq3vDq4Bh3Ez2MbMa2Ey5LvJbAc16h31-Aw7Ne-4j6
-154d-17dc6-g3Jh3g5Jgt-Ndt-5Bl6Bm2Bz7Ej5fEh2FzEiv14Dq2BhEz2Ba2Ey2Ba2LzLwLyLxHr2Ac9Gq4Ac2h31-3Aw4-2j2-j6
-173AjJf4g14t-Oj-8Bl5-4Bm3Ej2f6Eh2Ei2v14Ez4Ba6BnBd3Hr4MrGoGq6As3h31-5Aw4-2j9
-173Aj6g13-12Bl3-5Bm3f9EhEiv14Ba9Bn3ArFc3Bd2KtGo2As9h31-4Aw4j11
-163d-7Aj8g13-23Cmf9Bk2v13Ba9Bn2Ar2Fc4BdGp2As12h29-5Aw-2j8-2j
-62c5-95d2-6Aj9g13f4-3f6-9Cm2f10Bk2v12Ba9BnAr3BdMn2FcBdGp2As19h23-6j6-5j
-63c12-95Aj8g13f7-f15Cm2f11Bkv12Ba6Bn4Ar4IrFe2qCq2As19h23-7j3-8j
-63c13-87d2-5Aj7g14f23Cm2f11Bk2v12Ba5BnAr6HqIrOrFeq2CqKs2CrAs17h23-6j3-8j
-61c-2c16-86c-2Aj6g15f24Cm2f12Bk-v10Bn7Ar5BdHqFe3q3DwIoCr3As9Cq3As3h23-6j
-61c-2c17-80c6fAj4g18f39-v11Dr2Ar4Ci3Bd3q7Dw2Io2Cr3AsCrGn3Cq3MsCqKrKuh23-7j2
-64c17-80c4-fAj5g18f40-v11Dr2Ar3Ci2Ff2Bdq9Dw4Cr2KmKlGn2KqJnGb2Jr2MpBvh23-5j3-10j-j
-65c4-c13-82f2Aj4g19f42-v3Bkv4Dr3Ar3Ci2Ff2q13Dw3KoKnJlJo2JpGbJjJqr2Bvh22-5j3-13j
-67c16-82f2Ajf5g18f24-f16-2Bk2fv4DrAr4Ci4Ffq16En2Jk4JsFnr2Bv2h21-h2Nf2-6j-9j
-64c-2c16-81f9g19f24-f21-8Ci2Hn2Mm2Hj2q13EnDl4JmJtFnr2Bv2h23j4-15j-11j
-69c2-c11-13c4-63f10gb2g21f19-2f22-7CiHnFb4Hj2q10En3Dl5Fn2r2Bv3h4Ft2h12-h3
-69c2-2c10-7c-4c8-60f10gb4g14bg6f18-f22-8Fb6Hkq8Cu3KpGmDl4Eor6BvhOcObFt4h6OvPbh2-3h2
-73c10-6c5-c10-57f11gb5g11b5g6f39-9Hl3FbHmHkFd6qCu2FqCuGm2Dl4Eor6BvNz2Bt2z2Ft2h6-6hOz
-74c10-5c5-6c6-Fa-54f11gb7g7b7g8f15-f20-11Hl2Hm2Cz6FdCu2Fq5-4Eor6AgNyFl2Bt2z3-h2-10o2
-69c-4c11-3c5-9c4Fa2Hbc3-51f10g2b7g5b8g9f14-2f18-14Cz5Il3FdCu2Fr2Fq2-5r5Ag3Cy2FlBt2z2-h4-9o
-65c-2c2-5c18-12Fa2Hb2c6-Bq-46f11gb8gb11g9f15-2f17-14Cz4FkNsCjIlMoHp2Fr2-8r4AgAo3Cy3OaBtz-h3-9o3
-77c16-3c-11c-3c3-BwBq-36d2-7f11gb20g9f16-f16-16Cz2Fk2CwCj2MqHpFrCj-10r3Ag2AoCy5Bt2z-12o3
-79c16-23b2-34d2-d-5g4f7gb19g10f31-18CzFk2CvCwCj4Iz-11r4AgAo5Cy2Bt2z-10o4
-82c3-c11-19c-b-36d3-4bgb2g9b18g11f17-f11-20MlMkCvCw2Cj4-12r2-rAgAo6CyFlBtz-10o4
-87c11-20b2-35d2-5b5g2b24g10f13Ax5f10-23MjCvCw2Cj3-12r-3rAgAo3Ea3NpHzNqz2-10o5
-88c9-c2-63b21Bo9Ga2g8f13AxAi3Ax2f7-25Cv2Cw2IcIz2-11q3-2rAg2Ao2EaFj2Hz2Ebz2-10o5
-92c5-c-8c2Ls2Okc-50x4b16Bo2BrBo4Br4Gag8f12Ax2Ai4AxFvgf2-6f3-19NrIaCvIbIcDh2-11q2-3r2AgAo2EaFj3Eb2z2-9o7
-93c4-8c9-c2-46d2x2b16BoBr9Bo2g8f11Ax2Ai5FvFwJi-3Aa5-20Cf2-Ia2IbDh2-12q2-3r2Ag-2EaFj2Eb2z3-9o7
-94c3-7c15-45x2b17BoBr9Bobg9f10AxAi5BjFw2BiAa8-20Cf2-CfFm2Dh2-12q-4rAg2-3Eb4z2-9o9
-94c26-46b12-2b3DuHoBr7bg9bgf-f6-fAxAi5Bj3BiAa7-25CfFmDhDf2-11q-4AoAgAo2-3z3-10o2-2o6
-96c25-48b9-2b2DuEf2HoBr-Br-3b2g6b3g2-8Ai8Bj3Bi3Aa4-22Cf-2CfFmDhDf3-11q-4Ao3-3z3-9o4-2o5
-98c22-50b8-2b2DuEf4Dx-2b5g3b8-6Ai9Bj5Bi2Aa2-22At-6Df3-11q-4Ao3-15Ec2o-2o6
-102c18-3Bw-47b6-3b2DuEf3Dx3b18-7Ai6Bj5Bi2Aa3-22At2-5Df3-11q-5Im4-13Ec3-o7
-92c-9c17ld-Bw3Bq2b-44b6-6Ef2Dx2Mgb10Amb4p4-6AiEgAi3Bj6BiAa3-23At2-6Df-14e3-2Im2Bf2-10Bf2Ec4o2-2o2e
-102c13lcl3dBw4Bqb2x-43b3-12Dxb10Am4Bpp8-2u2Eg3AiBjFyFxBi4Aa3-23At2-21e4-Bf4-3e2-4Bf2Be2NcEco-6e2
-98c-2c14l3d3Bw4Bq2x2d-58cb9Am4Bp2p7u6Eg2Fy2FxAa6-24At2-22e4Bf4-e4-3Bf3Bee2-7e2
-101c10l2c2l2d4-Ip3Mi2xd2-59Ev3b6Am4Bp2p8u8Cn2Aa5-25At2-21e6BeBf3e4Be-Bf3Be2e3-6e-e2
-87m2-11m2c8l7d6Ip2d6-56d-Ev3b5Am5Bpp9u8CnAa5-27At-23e5BeNb2-2e2Be6e8-e5-2e
-88m3-8m6c4l2d2l2d16-19d-35d-2Ev3b5Am5Bp2p7u9CnAa3-28At2-23e8-2e3Be2e13-2e3-4e
-88m3-8m7c3l2d23-54b9Am5Bp2p6u10Cn2Aa-30At-24e8-3e9-e5-3e10
-88m3-8m8c3ld25-49c-2b8Am7Bp2p4HhOxu10Cn-56e9-e10-e20
-98m12ld30-48b11Am4p4Hh3u11-57e10-e7-e23
-99m11ld31-5d-42b5Am2b7p7u10-14b-44e9-e7-e6-e16
-98m9Az4d33-47bx2bAm2b7p7u9-15b-46e4-8e3-2e5-5e-e10
-98m8Az2d37-46bx3Mhxb9p4u10-13b-b-46e6-2e-e-6e6-2e-3e4-2e4
-98m8Azd39-46xd3xb3xb3p7u9-12b-52e11-4e-3e-4e3-2e-3e3
-39b-60m5Az2d39-46d4x5Csp9u9-12b-3b-49e10-4e2-3e7-5e4
-39b2-59m6Az2d38-47d4x3dCsp9u9-70e14Fh2IuFhe4-5e4
-39b3-59m5Az4d3Ad2d30-47d9Cs2p6-2u9-6b2-68e5-2eFh2Iu-13e
-40b2-59m6Az3Ad5d29-49d9Cs3p4-5u5It2-15b-63e5
-102m7AzAbAdAb2Ad2d27-50d9Cs3p4-5It6d-2g-5w
-102m9Ab4Ad3d25-49d13-p4-4d7-2g2b-2w2-127Al
-3b-99m7Ab7Ad3d22-50d13-3p2-4d7-6w4-115b2
-b2-28b-b3-2b-64m7Ab9Add22-50d10-8d11-6w4-115b3
-25b-5b5-3b-64m6Ab9Add22-49d11-6By2Bx2d9-4w6-115b3
Al-25b5-2b5-67m5Ab9Ad3d20-49d12-4By3Bx3d8-3w7-116b2-8Al3
Al2-27b2-3b-b4-b-65m3Ab11Ad2d18-50d12IvAhDgBy6Bx2d5-4w7-118b-8Al3
Al2-37b-b3-65mAb12Add18-59Iv2Ah3DgBy6Bx2d3-7w6-118b2-7Al3
Al2-36b4-67c2Ab7Dj3GdAdd18-59Ah5Dg2By5Bx2d2-8w6-7b-5b-99b-5b-7Al3
-Al-38b2-67c2Ab6Dj2Ay2Gd2d17-10d2-48Ah6Dg2By4Bx2d2-7w6-6b-b-105b5-b
-39b-b-b2-64c2Ab6DjAy4Ced17-60Ah7Dg3ByBx2d3-7w6-6b-108b5-5Al
-28b-14b-65c2Ab6DjAy4Ce3d15-59Ah8Fp2OoOnOmd4-7w6-117b2
-30b-b-11b2-63c9Ay6Ce2d11-62Ah7Fp2Fo3Iqd4-7w5
-109c10Ay5Ce2d8-65Ap2Ah5Fp3Fo2Iqd4-7w5
-109c12Ay4Celd6-66Ap2Ah2ApAh3Op2OqFod3-10w4
-74c-24c2-8c12Ay5ld5-67Ap6Ah2PaCc-2CcOw
-35b-34c-37c13Ay3Cel2d5-67Ap7Ah-2Cc4
-108c15l2d7-64Ap10-2Cc5
-108c14l2d7-65Ap9-4Cc3
-108c14l3d5-67Ap9-3Cc2
-108c15l4d3-67Ap9-4Cc
-108c18ld2-68Cl2Ap4Cl2
-99c-c-6c18ld-69Cl7
-107c20-71Cl6
-107c16
-106c18
-106c18
-106c17
-106c13
-106c12
-105c13
-105c12
-105c11
-104c11
-104c11
-104c10-103Cl
-104c11
-104c11
-104c9
-104c9
-104c8
-104c8
-105c8
-106c11-66k
-108c6`.split('\n');

/** The editions of the languages official around a point, by host label, in alphabetical order, so that no side comes first; none where only English is, and at sea. @param {number} lat @param {number} lng @returns {string[]} */
export function placeEditions(lat, lng) {
  let left = Math.floor((lng + 180) % 360);
  for (const [, set, run] of (ROWS[Math.min(179, Math.floor(90 - lat))] ?? '').matchAll(/(-|[A-Z]?[a-z])(\d*)/g)) {
    left -= Number(run || 1);
    if (left >= 0) continue;
    return set === '-' ? [] : SETS[(set.length > 1 ? (set.charCodeAt(0) - 64) * 26 : 0) + set.charCodeAt(set.length - 1) - 97].split(',');
  }
  return [];
}
